/**
 * When each slide was added and last changed, from the git history of the deck
 * files. The dev server of the deck answers `/__prep/blame` (a Vite plugin of
 * the project); without it nothing is marked.
 */
import type { SlideRoute } from '@slidev/types'
import { useLocalStorage } from '@vueuse/core'
import { computed, shallowRef } from 'vue'
import { slides } from './slides'

export interface SlideAge {
  /** Unix seconds of the oldest line of the slide: when it was added, or rewritten from scratch */
  added: number
  /** Unix seconds of the newest line */
  changed: number
}

export const slideAges = shallowRef<ReadonlyMap<number, SlideAge>>(new Map())
/** `undefined` until asked, `false` if the dev server has no git history to offer */
export const slideAgesAvailable = shallowRef<boolean | undefined>(undefined)
/** A slide counts as recent for this many days */
export const slideRecentDays = useLocalStorage('slidev-recent-days', 90)
export const slideRecentDayOptions = [14, 30, 60, 90, 180]

type BlameRuns = [count: number, time: number][]

const blameCache = new Map<string, Promise<number[] | undefined>>()

function loadBlame(filepath: string) {
  let pending = blameCache.get(filepath)
  if (!pending) {
    pending = fetch(`/__prep/blame?file=${encodeURIComponent(filepath)}`)
      .then(async (response) => {
        if (!response.ok || !response.headers.get('content-type')?.includes('json'))
          return undefined
        const { lines } = await response.json() as { lines?: BlameRuns }
        if (!Array.isArray(lines))
          return undefined
        const times: number[] = []
        for (const [count, time] of lines) {
          for (let i = 0; i < count; i++)
            times.push(time)
        }
        return times
      })
      .catch(() => undefined)
    blameCache.set(filepath, pending)
  }
  return pending
}

let loading: Promise<void> | undefined

export function loadSlideAges(force = false): Promise<void> {
  if (!__DEV__)
    return Promise.resolve()
  if (force) {
    loading = undefined
    blameCache.clear()
  }
  return loading ??= (async () => {
    const files = [...new Set(slides.value.map(route => route.meta?.slide?.filepath).filter(Boolean) as string[])]
    if (!files.length)
      return
    // The first answer tells whether the endpoint exists at all
    const first = await loadBlame(files[0])
    if (!first) {
      slideAgesAvailable.value = false
      return
    }
    slideAgesAvailable.value = true
    const queue = files.slice(1)
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (queue.length)
        await loadBlame(queue.shift()!)
    }))
    // The slide index knows where a slide starts in its file; it ends where the next one starts
    const starts = new Map<string, number[]>()
    for (const route of slides.value) {
      const slide = route.meta?.slide as { filepath?: string, start?: number } | undefined
      if (slide?.filepath && slide.start != null)
        starts.set(slide.filepath, [...(starts.get(slide.filepath) ?? []), slide.start])
    }
    for (const list of starts.values())
      list.sort((a, b) => a - b)

    const ages = new Map<number, SlideAge>()
    for (const route of slides.value) {
      const slide = route.meta?.slide as { filepath?: string, start?: number } | undefined
      const times = slide?.filepath ? await loadBlame(slide.filepath) : undefined
      if (!times || !slide?.filepath || slide.start == null)
        continue
      const start = slide.start
      const end = starts.get(slide.filepath)?.find(other => other > start) ?? times.length
      let added = Number.POSITIVE_INFINITY
      let changed = 0
      for (let line = Math.max(0, start); line < Math.min(end, times.length); line++) {
        const time = times[line]
        // 0 marks a blank line or a slide separator
        if (!time)
          continue
        if (time < added)
          added = time
        if (time > changed)
          changed = time
      }
      if (changed)
        ages.set(route.no, { added, changed })
    }
    slideAges.value = ages
  })()
}

const recentSince = computed(() => Date.now() / 1000 - slideRecentDays.value * 86400)

/** The normalized slide titles the deck files had N days ago, per N */
const oldTitles = shallowRef<ReadonlyMap<number, ReadonlySet<string> | null>>(new Map())
const titlesLoading = new Map<number, Promise<void>>()

const RE_TAGS = /<[^>]*>/g
const RE_SOFT_HYPHEN = /&shy;|\u00AD/g
const RE_MARKUP = /[`*_]/g
const RE_SPACES = /\s+/g

function normalizeTitle(title: unknown) {
  return String(title ?? '')
    .replace(RE_TAGS, '')
    .replace(RE_SOFT_HYPHEN, '')
    .replace(RE_MARKUP, '')
    .replace(RE_SPACES, ' ')
    .trim()
    .toLowerCase()
}

function loadOldTitles(days: number) {
  let pending = titlesLoading.get(days)
  if (!pending) {
    pending = fetch(`/__prep/titles?days=${days}`)
      .then(async (response) => {
        const data = response.ok && response.headers.get('content-type')?.includes('json')
          ? await response.json() as { rev?: string | null, titles?: string[] }
          : undefined
        const next = new Map(oldTitles.value)
        // Without history that far back nothing can be told apart
        next.set(days, data?.rev && Array.isArray(data.titles) ? new Set(data.titles.map(normalizeTitle)) : null)
        oldTitles.value = next
      })
      .catch(() => {})
    titlesLoading.set(days, pending)
  }
  return pending
}

function slideTitle(route: SlideRoute) {
  const slide = route.meta?.slide as { title?: string, frontmatter?: Record<string, any> } | undefined
  return normalizeTitle(slide?.frontmatter?.title ?? slide?.title)
}

/**
 * Added within the chosen number of days: every line is that recent and the deck
 * had no slide of this title before. Anything else that changed counts as edited.
 */
export function isSlideNew(route: SlideRoute | undefined) {
  if (!route || !slideAgesAvailable.value)
    return false
  const days = slideRecentDays.value
  const titles = oldTitles.value.get(days)
  if (titles === undefined) {
    loadOldTitles(days)
    return false
  }
  // Every line of the slide was written within the window …
  const age = slideAges.value.get(route.no)
  if (!age || age.added < recentSince.value)
    return false
  // … and the deck had no slide of this title before: a retitled or reformatted slide is not new
  const title = slideTitle(route)
  return titles === null || (Boolean(title) && !titles.has(title))
}

/** Older, but edited within the chosen number of days */
export function isSlideEdited(route: SlideRoute | undefined) {
  const age = route && slideAges.value.get(route.no)
  return Boolean(age && age.changed >= recentSince.value && !isSlideNew(route))
}

export function formatSlideAge(seconds: number | undefined) {
  if (!seconds)
    return ''
  return new Date(seconds * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}
