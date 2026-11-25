/**
 * Preparation mode: trainer-only material next to each slide.
 *
 * The material lives in sidecar files, one per deck file, in a `prep` folder
 * beside it: `src/course/deck/prep/2-web.prep.yml` belongs to
 * `src/course/deck/2-web.md`. An entry names its slide by title; slides that
 * share a title within the file are taken in order.
 *
 * Nothing of this reaches a build or a PDF: the print routes never import this
 * module, and the files are not part of the slide markdown.
 */
import type { SlideRoute } from '@slidev/types'
import type { ShallowRef } from 'vue'
import { useLocalStorage } from '@vueuse/core'
import { computed, shallowRef, watch, watchEffect } from 'vue'
import { parse } from 'yaml'
import { configs } from '../env'
import { prepDeliveryLevel, prepSessionSkipped } from './prep-session'
import { getSlideFrontmatter, isSlideSkipped, isSlideSolutionHidden } from './slide-status'
import { slides } from './slides'

/** What the trainer intends for a slide in class. `skip: true` in the deck stays the hard switch. */
export type PrepTier = 'core' | 'optional' | 'if-time'
/** A tier, or why a slide is outside the presented sequence anyway */
export type PrepStatus = PrepTier | 'reference' | 'solution'

export interface PrepQuestion {
  q: string
  a?: string
}

export interface PrepLab {
  goal?: string
  minutes?: number
  checkpoints?: string[]
  failures?: string[]
  behind?: string
  fallback?: string
  debrief?: string
}

export interface PrepEntry {
  title: string
  /** The one thing to say on this slide */
  say?: string
  /** Planned minutes; a lab slide carries the lab time */
  min?: number
  tier?: PrepTier
  /** A question to put to the group */
  ask?: string
  /** A caveat for the trainer */
  watch?: string
  qa?: PrepQuestion[]
  lab?: PrepLab
  /** Background for the trainer: what the short speaker notes leave out */
  more?: string
  /** Starts a named block of the day at this slide */
  block?: string
  /** Starts this day of the course at this slide */
  day?: number
  /** Minutes of break taken before this slide */
  break?: number
}

export interface PrepChapter {
  title?: string
  story?: string
}

export interface PrepDeckOptions {
  /** Clock time a day starts, "09:00" */
  dayStart?: string
  /** Net teaching minutes of a day, breaks excluded */
  dayNet?: number
}

export interface PrepFile {
  /** Path of the sidecar from the deck root, with a leading slash */
  path: string
  /** Path of the deck file it belongs to, from the deck root */
  deckPath: string
  chapter?: PrepChapter
  deck?: PrepDeckOptions
  slides: PrepEntry[]
  error?: string
}

export interface PrepSlide {
  no: number
  file: PrepFile
  entry: PrepEntry
  /** Stable across renumbering: deck file, title and occurrence */
  key: string
}

export interface PrepOrphan {
  file: PrepFile
  entry: PrepEntry
}

export interface PrepPlanPoint {
  day: number
  /** Minutes into the day before this slide, breaks included */
  at: number
  /** Minutes this slide takes at the current delivery level, 0 if it is left out */
  minutes: number
  block?: string
}

export interface PrepDayTotals {
  day: number
  core: number
  optional: number
  ifTime: number
  breaks: number
  firstNo: number
}

interface PrepStore {
  files: ShallowRef<PrepFile[]>
  loaded: ShallowRef<boolean>
  onDisk: ShallowRef<boolean>
}

// Kept across hot updates, so that the views hold on to the same refs while
// this module is replaced after a sidecar was edited.
const store: PrepStore = import.meta.hot?.data.prepStore ?? {
  files: shallowRef<PrepFile[]>([]),
  loaded: shallowRef(false),
  onDisk: shallowRef(false),
}
if (import.meta.hot)
  import.meta.hot.data.prepStore = store

export const prepFiles = store.files
export const prepLoaded = store.loaded

const sources = import.meta.glob<string>(
  ['/src/**/*.prep.yml', '/prep/**/*.prep.yml', '/*.prep.yml'],
  { query: '?raw', import: 'default' },
)

const RE_SIDECAR_IN_FOLDER = /\/prep\/([^/]+)\.prep\.yml$/
const RE_SIDECAR = /\.prep\.yml$/
const RE_MARKDOWN = /\.md$/

function asList<T>(value: unknown): T[] {
  return Array.isArray(value) ? value as T[] : value == null ? [] : [value as T]
}

function parseFile(path: string, source: string): PrepFile {
  // `…/prep/2-web.prep.yml` belongs to `…/2-web.md`
  const deckPath = path.replace(RE_SIDECAR_IN_FOLDER, '/$1.md').replace(RE_SIDECAR, '.md')
  try {
    const data = (parse(source) ?? {}) as Record<string, any>
    const entries = asList<PrepEntry>(data.slides)
      .filter(entry => entry && typeof entry.title === 'string')
      .map(entry => ({
        ...entry,
        qa: asList<PrepQuestion | string>(entry.qa).map(item => typeof item === 'string' ? { q: item } : item),
        lab: entry.lab
          ? {
              ...entry.lab,
              checkpoints: asList<string>(entry.lab.checkpoints).map(String),
              failures: asList<string>(entry.lab.failures).map(String),
            }
          : undefined,
      }))
    return { path, deckPath, chapter: data.chapter, deck: data.deck, slides: entries }
  }
  catch (error) {
    return { path, deckPath, slides: [], error: String((error as Error)?.message ?? error) }
  }
}

let loading: Promise<void> | undefined

export function loadPrep(force = false): Promise<void> {
  if (force)
    loading = undefined
  return loading ??= Promise.all(
    Object.entries(sources).map(async ([path, load]) => parseFile(path, await load())),
  ).then((files) => {
    store.files.value = files.sort((a, b) => a.path.localeCompare(b.path))
    store.loaded.value = true
  })
}

/** Titles are compared without markup, soft hyphens, case and punctuation at the ends */
export function normalizePrepTitle(title: string | undefined) {
  return (title ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/&shy;|­/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/[`*_]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

function slideTitle(route: SlideRoute) {
  const slide = route.meta?.slide
  return String(getSlideFrontmatter(route).title ?? slide?.title ?? '')
}

function slideFilepath(route: SlideRoute) {
  return String(route.meta?.slide?.filepath ?? '').replace(/\\/g, '/')
}

const matched = computed(() => {
  const bySlide = new Map<number, PrepSlide>()
  const orphans: PrepOrphan[] = []
  for (const file of prepFiles.value ?? []) {
    const routes = slides.value.filter(route => slideFilepath(route).endsWith(file.deckPath))
    // A sidecar of a deck file this deck does not include, such as another language
    if (!routes.length)
      continue
    const used = new Set<number>()
    const seen = new Map<string, number>()
    for (const entry of file.slides) {
      const title = normalizePrepTitle(entry.title)
      const route = routes.find(r => !used.has(r.no) && normalizePrepTitle(slideTitle(r)) === title)
      if (!route) {
        orphans.push({ file, entry })
        continue
      }
      used.add(route.no)
      const nth = seen.get(title) ?? 0
      seen.set(title, nth + 1)
      bySlide.set(route.no, { no: route.no, file, entry, key: `${file.deckPath}#${title}#${nth}` })
    }
  }
  return { bySlide, orphans }
})

export const prepBySlide = computed(() => matched.value.bySlide)
export const prepOrphans = computed(() => matched.value.orphans)

export function getPrepStatus(route: SlideRoute | undefined): PrepStatus {
  if (!route)
    return 'core'
  if (isSlideSolutionHidden(route))
    return 'solution'
  if (isSlideSkipped(route))
    return 'reference'
  return prepBySlide.value.get(route.no)?.entry.tier ?? 'core'
}

export const prepStatusLabels: Record<PrepStatus, string> = {
  'core': 'Core',
  'optional': 'Optional',
  'if-time': 'If time',
  'reference': 'Reference',
  'solution': 'Solution',
}

function isInLevel(status: PrepStatus, level = prepDeliveryLevel.value) {
  if (status === 'reference' || status === 'solution')
    return false
  if (level === 'core')
    return status === 'core'
  if (level === 'no-if-time')
    return status !== 'if-time'
  return true
}

/** Slides of the presented sequence that the delivery level leaves out */
watchEffect(() => {
  const skipped = new Set<number>()
  if (prepLoaded.value && prepDeliveryLevel.value !== 'full') {
    for (const route of slides.value) {
      const status = getPrepStatus(route)
      if (status !== 'reference' && status !== 'solution' && !isInLevel(status))
        skipped.add(route.no)
    }
  }
  prepSessionSkipped.value = skipped
})

export const prepDeckOptions = computed<Required<PrepDeckOptions>>(() => {
  const merged: PrepDeckOptions = {}
  for (const file of prepFiles.value ?? [])
    Object.assign(merged, file.deck)
  return { dayStart: merged.dayStart ?? '09:00', dayNet: merged.dayNet ?? 390 }
})

/** A deck has a day plan once a sidecar sets the day options or starts a day at a slide */
export const prepHasPlan = computed(() => (prepFiles.value ?? []).some(file =>
  slides.value.some(route => slideFilepath(route).endsWith(file.deckPath))
  && (file.deck || file.slides.some(entry => entry.day != null))))

/** Minutes a slide is planned with; a slide without an entry counts one minute */
export function getPrepMinutes(route: SlideRoute) {
  const entry = prepBySlide.value.get(route.no)?.entry
  return entry?.min ?? entry?.lab?.minutes ?? 1
}

/** Where each slide sits in its day at the current delivery level, and the totals per day and tier */
export const prepPlan = computed(() => {
  const points = new Map<number, PrepPlanPoint>()
  const days: PrepDayTotals[] = []
  let current: PrepDayTotals | undefined
  let at = 0
  let block: string | undefined
  for (const route of slides.value) {
    const entry = prepBySlide.value.get(route.no)?.entry
    const status = getPrepStatus(route)
    if (status === 'reference' || status === 'solution') {
      points.set(route.no, { day: current?.day ?? 1, at, minutes: 0, block })
      continue
    }
    if (!current || (entry?.day != null && entry.day !== current.day)) {
      current = { day: entry?.day ?? (current ? current.day + 1 : 1), core: 0, optional: 0, ifTime: 0, breaks: 0, firstNo: route.no }
      days.push(current)
      at = 0
      block = undefined
    }
    if (entry?.block)
      block = entry.block
    const minutes = getPrepMinutes(route)
    const included = isInLevel(status)
    if (entry?.break && included) {
      at += entry.break
      current.breaks += entry.break
    }
    points.set(route.no, { day: current.day, at, minutes: included ? minutes : 0, block })
    if (status === 'core')
      current.core += minutes
    else if (status === 'optional')
      current.optional += minutes
    else
      current.ifTime += minutes
    if (included)
      at += minutes
  }
  return { points, days }
})

export function formatPrepClock(minutesIntoDay: number, dayStart = prepDeckOptions.value.dayStart) {
  const [h, m] = dayStart.split(':').map(Number)
  const total = (h || 0) * 60 + (m || 0) + Math.round(minutesIntoDay)
  return `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

export function formatPrepMinutes(minutes: number) {
  const rounded = Math.round(minutes)
  if (rounded < 60)
    return `${rounded} min`
  return `${Math.floor(rounded / 60)} h ${String(rounded % 60).padStart(2, '0')}`
}

// --- Rehearsal -----------------------------------------------------------

export type PrepMark = 'ok' | 'shaky'

const deckId = String(configs.title ?? 'deck').replace(/\s+/g, '-').toLowerCase()

/** How sure the trainer is of each slide, by the slide's stable key. Kept in the browser. */
export const prepMarks = useLocalStorage<Record<string, PrepMark>>(`slidev-prep-marks:${deckId}`, {}, { mergeDefaults: false })
/** The talking time of the last rehearsal of each slide, in seconds */
export const prepTimes = useLocalStorage<Record<string, number>>(`slidev-prep-times:${deckId}`, {}, { mergeDefaults: false })
export const prepRehearsing = useLocalStorage('slidev-prep-rehearsing', false)

/**
 * The marks and times are also kept on disk when the dev server of the deck
 * offers `/__prep/state` (a Vite plugin of the project), so that they outlive
 * the browser profile and the port the deck happens to run on.
 */
export const prepStateOnDisk = store.onDisk
const stateUrl = `/__prep/state?deck=${encodeURIComponent(deckId)}`
let stateLoading: Promise<void> | undefined
let saveTimer: ReturnType<typeof setTimeout> | undefined

interface PrepState { marks?: Record<string, PrepMark>, times?: Record<string, number> }

/** What the file is known to hold; a save sends only the difference to it */
let synced: Required<PrepState> = { marks: {}, times: {} }
/** A dev server that merges patches says so; an older one takes the whole state */
let mergesPatches = false

function diff<T>(now: Record<string, T>, before: Record<string, T>) {
  const patch: Record<string, T | null> = {}
  for (const key of Object.keys(now)) {
    if (now[key] !== before[key])
      patch[key] = now[key]
  }
  for (const key of Object.keys(before)) {
    if (!(key in now))
      patch[key] = null
  }
  return patch
}

function adopt(state: PrepState) {
  synced = { marks: { ...state.marks }, times: { ...state.times } }
  if (JSON.stringify(prepMarks.value) !== JSON.stringify(synced.marks))
    prepMarks.value = { ...synced.marks }
  if (JSON.stringify(prepTimes.value) !== JSON.stringify(synced.times))
    prepTimes.value = { ...synced.times }
}

function saveState() {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(async () => {
    const marks = diff(prepMarks.value, synced.marks)
    const times = diff(prepTimes.value, synced.times)
    if (!Object.keys(marks).length && !Object.keys(times).length)
      return
    try {
      const response = await fetch(stateUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(mergesPatches
          ? { patch: { marks, times } }
          : { marks: prepMarks.value, times: prepTimes.value }),
      })
      if (!response.ok)
        throw new Error(await response.text())
      // The answer is the merged file, with the marks other open pages made
      if (mergesPatches)
        adopt(await response.json() as PrepState)
      else
        synced = { marks: { ...prepMarks.value }, times: { ...prepTimes.value } }
    }
    catch (error) {
      console.error('[Slidev] Failed to save the preparation marks', error)
    }
  }, 400)
}

export function loadPrepState(): Promise<void> {
  return stateLoading ??= fetch(stateUrl)
    .then(async (response) => {
      if (!response.ok || !response.headers.get('content-type')?.includes('json'))
        return
      const data = await response.json() as PrepState
      mergesPatches = response.headers.get('x-prep-state') === 'merge'
      prepStateOnDisk.value = true
      // The file wins; marks made in this browser before there was a file are added to it
      const hadFile = Boolean(data.marks || data.times)
      const local = { marks: { ...prepMarks.value }, times: { ...prepTimes.value } }
      adopt(data)
      if (!hadFile) {
        prepMarks.value = local.marks
        prepTimes.value = local.times
        saveState()
      }
      watch([prepMarks, prepTimes], saveState)
    })
    .catch(() => {})
}

export function getPrepKey(route: SlideRoute | undefined) {
  if (!route)
    return ''
  return prepBySlide.value.get(route.no)?.key
    ?? `${slideFilepath(route).split('/').slice(-3).join('/')}#${normalizePrepTitle(slideTitle(route))}`
}

export function getPrepMark(route: SlideRoute | undefined): PrepMark | undefined {
  return prepMarks.value[getPrepKey(route)]
}

export function setPrepMark(route: SlideRoute | undefined, mark: PrepMark | undefined) {
  const key = getPrepKey(route)
  if (!key)
    return
  const next = { ...prepMarks.value }
  if (mark)
    next[key] = mark
  else
    delete next[key]
  prepMarks.value = next
}

/** The sidecar a slide's material is in, or would be in, as an absolute path for the editor */
export function getPrepSidecarPath(route: SlideRoute | undefined) {
  const filepath = route ? slideFilepath(route) : ''
  if (!filepath)
    return ''
  const dir = filepath.slice(0, filepath.lastIndexOf('/'))
  const name = filepath.slice(filepath.lastIndexOf('/') + 1).replace(RE_MARKDOWN, '')
  return `${dir}/prep/${name}.prep.yml`
}

if (import.meta.hot) {
  // An edited sidecar replaces this module; read the files again into the kept store
  import.meta.hot.accept()
  if (store.loaded.value)
    loadPrep(true)
}
