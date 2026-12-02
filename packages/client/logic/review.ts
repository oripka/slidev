/**
 * Review of the previous course day.
 *
 * A deck marks questions with `review: easy | medium | hard` in the frontmatter. A question
 * checks the slide before it, or the slide named by `after: "title"`. While the trainer
 * presents, the slides shown are noted per calendar day. On the next course day the presenter
 * offers a review run: the questions whose slide was shown on the previous day, easy ones
 * first, and then back to the slide where that day ended.
 *
 * The log lives in the browser and, when the dev server of the deck offers `/__prep/state`
 * (a Vite plugin of the project), also on disk, so that it outlives the port and the browser.
 * Nothing of this reaches a build or a PDF.
 */
import type { SlideRoute } from '@slidev/types'
import type { Ref } from 'vue'
import { useLocalStorage, useNow } from '@vueuse/core'
import { computed, onScopeDispose, watch } from 'vue'
import { configs } from '../env'
import { getSlideFrontmatter, isSlideReview, isSlideSkipped } from './slide-status'
import { slides } from './slides'

export type ReviewLevel = 'easy' | 'medium' | 'hard'

interface ReviewDay {
  /** Keys of the slides shown on this day */
  keys: string[]
  /** The slide shown last */
  last?: string
}

interface ReviewState {
  /** Slides shown, by local date "2026-12-01" */
  shown: Record<string, ReviewDay>
  /** Questions asked, key → date */
  asked: Record<string, string>
  /** The date the trainer said "not today" */
  dismissed?: string
  /** A running review: the questions in order, and the slide to return to */
  run?: { list: string[], back?: string }
}

export interface ReviewItem {
  route: SlideRoute
  key: string
  level: ReviewLevel
  /** The slide the question checks */
  source: SlideRoute
  asked: boolean
}

/** A slide counts as shown after this many seconds, a question as asked after a shorter look */
const SHOWN_AFTER = 8000
const ASKED_AFTER = 3000
/** A weekend may lie between two course days, a week does not */
const MAX_GAP_DAYS = 3
const KEEP_DAYS = 21
/** Until this hour the presenter offers the review by itself; later it is a small button */
const MORNING_UNTIL = 11

const LEVELS: ReviewLevel[] = ['easy', 'medium', 'hard']

const deckId = String(configs.title ?? 'deck').replace(/\s+/g, '-').toLowerCase()
const state = useLocalStorage<ReviewState>(`slidev-review:${deckId}`, { shown: {}, asked: {} }, { mergeDefaults: true })
const now = useNow({ interval: 60_000 })

function dateOf(date: Date) {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

const today = computed(() => dateOf(now.value))

function normalizeTitle(title: unknown) {
  return String(title ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/&shy;|­/g, '')
    .replace(/[`*_]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

function titleOf(route: SlideRoute) {
  return normalizeTitle(getSlideFrontmatter(route).title ?? route.meta?.slide?.title)
}

/** Stable across edits of the deck: the file and the title, not the slide number */
export function getReviewKey(route: SlideRoute | undefined) {
  if (!route)
    return ''
  const filepath = String(route.meta?.slide?.filepath ?? '').replace(/\\/g, '/')
  return `${filepath.split('/').slice(-3).join('/')}#${titleOf(route)}`
}

const routeByKey = computed(() => {
  const map = new Map<string, SlideRoute>()
  for (const route of slides.value) {
    const key = getReviewKey(route)
    if (!map.has(key))
      map.set(key, route)
  }
  return map
})

function levelOf(route: SlideRoute): ReviewLevel {
  const level = String(getSlideFrontmatter(route).review).toLowerCase() as ReviewLevel
  return LEVELS.includes(level) ? level : 'medium'
}

/** Every question of the deck with the slide it checks */
const questions = computed(() => {
  const byTitle = new Map<string, SlideRoute>()
  for (const route of slides.value) {
    if (!isSlideReview(route) && !byTitle.has(titleOf(route)))
      byTitle.set(titleOf(route), route)
  }
  const list: { route: SlideRoute, source: SlideRoute }[] = []
  let before: SlideRoute | undefined
  for (const route of slides.value) {
    if (!isSlideReview(route)) {
      before = route
      continue
    }
    if (isSlideSkipped(route))
      continue
    const after = getSlideFrontmatter(route).after
    const source = after ? byTitle.get(normalizeTitle(after)) : before
    if (source)
      list.push({ route, source })
    else if (__DEV__ && after)
      console.warn(`[Slidev] Review question "${titleOf(route)}": no slide titled "${after}"`)
  }
  return list
})

function daysBetween(a: string, b: string) {
  return Math.round((new Date(`${b}T12:00`).getTime() - new Date(`${a}T12:00`).getTime()) / 86_400_000)
}

/** The last day before today on which slides were shown */
export const reviewDay = computed(() => {
  const day = Object.keys(state.value.shown ?? {})
    .filter(date => date < today.value && state.value.shown[date]?.keys?.length)
    .sort()
    .at(-1)
  return day && daysBetween(day, today.value) <= MAX_GAP_DAYS ? day : undefined
})

/** The questions to the slides of that day, easy ones first */
export const reviewItems = computed<ReviewItem[]>(() => {
  // Without a logged day (first use, another browser) every question of the deck is on offer
  const day = reviewDay.value
  const shown = day ? new Set(state.value.shown[day].keys) : undefined
  const asked = state.value.asked ?? {}
  return questions.value
    .filter(({ source }) => !shown || shown.has(getReviewKey(source)))
    .map(({ route, source }) => {
      const key = getReviewKey(route)
      return { route, source, key, level: levelOf(route), asked: Boolean(asked[key]) }
    })
    // A question asked on an earlier day is done; one asked today stays in today's list
    .filter(item => !item.asked || asked[item.key] === today.value)
    .sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level) || a.route.no - b.route.no)
})

/** The deck has review questions at all: the play view keeps its button then */
export const reviewAvailable = computed(() => questions.value.length > 0)

export const reviewOpen = computed(() => reviewItems.value.filter(item => !item.asked))

/** The slide the previous day ended on */
export const reviewResume = computed(() => {
  const day = reviewDay.value
  return day ? routeByKey.value.get(state.value.shown[day].last ?? '') : undefined
})

export const reviewDayLabel = computed(() => {
  if (!reviewDay.value)
    return 'all slides'
  const date = new Date(`${reviewDay.value}T12:00`)
  const gap = daysBetween(reviewDay.value, today.value)
  const name = date.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' })
  return gap === 1 ? `yesterday (${name})` : name
})

const runList = computed(() => (state.value.run?.list ?? [])
  .map(key => routeByKey.value.get(key))
  .filter((route): route is SlideRoute => Boolean(route)))

export const reviewRunning = computed(() => runList.value.length > 0)

/** Position of a slide in the running review, 0-based, or -1 */
export function getReviewRunIndex(no: number) {
  return runList.value.findIndex(route => route.no === no)
}

export const reviewRunLength = computed(() => runList.value.length)

/** The presenter offers the review by itself: in the morning, until it is done or declined */
export const reviewSuggested = computed(() =>
  reviewOpen.value.length > 0
  && Boolean(reviewDay.value)
  && !reviewRunning.value
  && state.value.dismissed !== today.value
  && now.value.getHours() < MORNING_UNTIL,
)

function patch(change: Partial<ReviewState>) {
  state.value = { ...state.value, ...change }
}

/** The first open question, and the questions after it as the run */
export function startReview(currentNo: number): SlideRoute | undefined {
  // Nothing open any more: the button stays, and runs through every question of the deck again
  const open = reviewOpen.value.length
    ? reviewOpen.value
    : questions.value.map(({ route }) => ({ route, key: getReviewKey(route) }))
  if (!open.length)
    return undefined
  const back = reviewResume.value ?? slides.value.find(route => route.no === currentNo && !isSlideReview(route))
  patch({ run: { list: open.map(item => item.key), back: getReviewKey(back) } })
  return open[0].route
}

/** Ends the run and names the slide to go on with */
export function endReview(): SlideRoute | undefined {
  const back = routeByKey.value.get(state.value.run?.back ?? '')
  patch({ run: undefined })
  return back
}

export function dismissReview() {
  patch({ dismissed: today.value, run: undefined })
}

/**
 * Inside a running review a step leads to the next question, and after the last one to the
 * slide the run returns to. Undefined wherever the regular walk applies.
 */
export function getReviewStep(currentNo: number, direction: 1 | -1): SlideRoute | undefined {
  const index = getReviewRunIndex(currentNo)
  if (index < 0)
    return undefined
  if (direction === 1)
    return runList.value[index + 1] ?? routeByKey.value.get(state.value.run?.back ?? '')
  return runList.value[index - 1]
}

// --- Disk ----------------------------------------------------------------

const stateUrl = `/__prep/state?deck=${encodeURIComponent(deckId)}`
let onDisk = false
let loading: Promise<void> | undefined
let saveTimer: ReturnType<typeof setTimeout> | undefined
let saved = { shown: '', asked: '' }

function load() {
  if (!__DEV__)
    return Promise.resolve()
  return loading ??= fetch(stateUrl)
    .then(async (response) => {
      if (!response.ok || response.headers.get('x-prep-state') !== 'merge')
        return
      const disk = await response.json() as Partial<ReviewState>
      onDisk = true
      // Both sides only ever add: the union is the truth
      const shown = { ...state.value.shown }
      for (const [date, day] of Object.entries(disk.shown ?? {})) {
        const local = shown[date]
        shown[date] = local
          ? { keys: [...new Set([...day.keys, ...local.keys])], last: local.last ?? day.last }
          : day
      }
      patch({ shown, asked: { ...disk.asked, ...state.value.asked } })
    })
    .catch(() => {})
}

function save() {
  if (!onDisk)
    return
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    const day = state.value.shown[today.value]
    const shown: Record<string, ReviewDay | null> = day ? { [today.value]: day } : {}
    for (const date of Object.keys(state.value.shown)) {
      if (daysBetween(date, today.value) > KEEP_DAYS)
        shown[date] = null
    }
    const next = { shown: JSON.stringify(shown), asked: JSON.stringify(state.value.asked) }
    if (next.shown === saved.shown && next.asked === saved.asked)
      return
    saved = next
    fetch(stateUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ patch: { shown, asked: state.value.asked } }),
    }).catch(() => {})
  }, 1500)
}

// --- Log -----------------------------------------------------------------

/**
 * Notes the slides the trainer shows, for the play and the presenter view. A slide counts
 * once it stayed on screen for a few seconds, so stepping through the deck leaves no trace.
 */
export function useReviewLog(currentSlideRoute: Ref<SlideRoute | undefined>, enabled: Ref<boolean>) {
  let timer: ReturnType<typeof setTimeout> | undefined
  load()

  function note(route: SlideRoute) {
    const key = getReviewKey(route)
    if (isSlideReview(route)) {
      if (state.value.asked?.[key] !== today.value)
        patch({ asked: { ...state.value.asked, [key]: today.value } })
    }
    else {
      const day = state.value.shown[today.value] ?? { keys: [] }
      if (day.last === key && day.keys.includes(key))
        return
      const shown = { ...state.value.shown }
      for (const date of Object.keys(shown)) {
        if (daysBetween(date, today.value) > KEEP_DAYS)
          delete shown[date]
      }
      shown[today.value] = { keys: day.keys.includes(key) ? day.keys : [...day.keys, key], last: key }
      patch({ shown })
    }
    save()
  }

  const stop = watch([currentSlideRoute, enabled], ([route, on]) => {
    clearTimeout(timer)
    if (!route || !on)
      return
    // Leaving the questions ends the run
    if (reviewRunning.value && getReviewRunIndex(route.no) < 0)
      patch({ run: undefined })
    timer = setTimeout(() => note(route), isSlideReview(route) ? ASKED_AFTER : SHOWN_AFTER)
  }, { immediate: true })

  onScopeDispose(() => {
    stop()
    clearTimeout(timer)
  })
}
