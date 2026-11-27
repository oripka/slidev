<script setup lang="ts">
import type { SlideRoute } from '@slidev/types'
import type { SlideSubmodule } from '../logic/modules'
import type { PrepMark, PrepStatus } from '../logic/prep'
import { useHead } from '@unhead/vue'
import { onKeyStroke, useLocalStorage, useTimestamp } from '@vueuse/core'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useNav } from '../composables/useNav'
import { configs, slidesTitle } from '../env'
import ClicksSlider from '../internals/ClicksSlider.vue'
import Controls from '../internals/Controls.vue'
import NoteDisplay from '../internals/NoteDisplay.vue'
import SlideContainer from '../internals/SlideContainer.vue'
import SlidesShow from '../internals/SlidesShow.vue'
import { findSlidePlace, getSlideModules } from '../logic/modules'
import {
  formatPrepClock,
  formatPrepMinutes,
  getPrepKey,
  getPrepMark,
  getPrepMinutes,
  getPrepSidecarPath,
  getPrepStatus,
  loadPrep,
  loadPrepState,
  prepBySlide,
  prepDeckOptions,
  prepFiles,
  prepHasPlan,
  prepLoaded,
  prepOrphans,
  prepPlan,
  prepRehearsing,
  prepStateOnDisk,
  prepStatusLabels,
  prepTimes,
  setPrepMark,
} from '../logic/prep'
import { prepDeliveryLevel, prepDeliveryLevels, prepSessionSkipped, prepViewActive } from '../logic/prep-session'
import { registerShortcuts } from '../logic/shortcuts'
import { formatSlideAge, isSlideEdited, isSlideNew, loadSlideAges, slideAges, slideAgesAvailable, slideRecentDayOptions, slideRecentDays } from '../logic/slide-ages'
import { getSlideFrontmatter } from '../logic/slide-status'
import { isInputting, showGotoDialog, showModuleOverview, showOverview } from '../state'

const {
  slides,
  currentSlideNo,
  currentSlideRoute,
  clicksContext,
  getPrimaryClicks,
  go,
  next,
  prev,
  hasNext,
  hasPrev,
  nextSlide,
  togglePrep,
} = useNav()

registerShortcuts()
useHead({ title: `Preparation - ${slidesTitle}` })

prepViewActive.value = true
onUnmounted(() => prepViewActive.value = false)
loadPrep()
loadPrepState()
loadSlideAges()

// --- The current slide ----------------------------------------------------

const prep = computed(() => prepBySlide.value.get(currentSlideNo.value))
const entry = computed(() => prep.value?.entry)
const status = computed(() => getPrepStatus(currentSlideRoute.value))
const mark = computed(() => getPrepMark(currentSlideRoute.value))
const plan = computed(() => prepPlan.value.points.get(currentSlideNo.value))
const minutes = computed(() => getPrepMinutes(currentSlideRoute.value))
const leftOut = computed(() => prepSessionSkipped.value.has(currentSlideNo.value))
const age = computed(() => slideAges.value.get(currentSlideNo.value))
const isNew = computed(() => isSlideNew(currentSlideRoute.value))
const isEdited = computed(() => isSlideEdited(currentSlideRoute.value))
const noteHtml = computed(() => currentSlideRoute.value?.meta?.slide?.noteHTML)
const hasMaterial = computed(() => {
  const e = entry.value
  return Boolean(e && (e.say || e.ask || e.watch || e.qa?.length || e.lab || e.more))
})

function titleOf(route: SlideRoute) {
  const title = String(getSlideFrontmatter(route).title ?? route.meta?.slide?.title ?? '')
  return title.replace(/<[^>]*>/g, '').replace(/&shy;|­/g, '').replace(/&amp;/g, '&').trim() || `Slide ${route.no}`
}

// --- Chapters: one per deck file -------------------------------------------

interface Chapter {
  id: string
  title: string
  story?: string
  routes: SlideRoute[]
}

const chapters = computed(() => {
  const list: Chapter[] = []
  let last: Chapter | undefined
  for (const route of slides.value) {
    const filepath = String(route.meta?.slide?.filepath ?? '')
    if (!last || last.id !== filepath) {
      const file = prepFiles.value.find(f => filepath.replace(/\\/g, '/').endsWith(f.deckPath))
      last = { id: filepath, title: file?.chapter?.title ?? titleOf(route), story: file?.chapter?.story, routes: [] }
      list.push(last)
    }
    last.routes.push(route)
  }
  return list
})

// Parts inside a chapter (named submodules, divider slides): a heading row in the outline
const slideModules = computed(() => getSlideModules(slides.value))
const partStarts = computed(() => {
  const starts = new Map<number, SlideSubmodule>()
  for (const m of slideModules.value) {
    for (const p of m.submodules)
      starts.set(p.start, p)
  }
  return starts
})
function partHeading(chapter: Chapter, route: SlideRoute) {
  const part = partStarts.value.get(route.no)
  // A part that is the whole chapter needs no second heading
  if (!part || (part.start === chapter.routes[0]?.no && part.end >= (chapter.routes.at(-1)?.no ?? 0)))
    return undefined
  return part.slides.some(r => matchesFilter(r) || r.no === currentSlideNo.value) ? part : undefined
}
const currentPlace = computed(() => findSlidePlace(slideModules.value, currentSlideNo.value))

const currentChapter = computed(() => chapters.value.find(c => c.routes.includes(currentSlideRoute.value)))
const expanded = ref(new Set<string>())
watch(currentChapter, (chapter) => {
  if (chapter && !expanded.value.has(chapter.id))
    expanded.value = new Set([...expanded.value, chapter.id])
}, { immediate: true })

function toggleChapter(id: string) {
  const set = new Set(expanded.value)
  if (set.has(id))
    set.delete(id)
  else
    set.add(id)
  expanded.value = set
}

type OutlineFilter = 'all' | 'shaky' | 'todo' | 'new'
const filter = useLocalStorage<OutlineFilter>('slidev-prep-filter', 'all')
const showReference = useLocalStorage('slidev-prep-show-reference', false)

function isPresented(route: SlideRoute) {
  const s = getPrepStatus(route)
  return s !== 'reference' && s !== 'solution'
}

function matchesFilter(route: SlideRoute) {
  if (filter.value === 'new')
    return isSlideNew(route) && (isPresented(route) || showReference.value)
  if (!isPresented(route))
    return showReference.value && filter.value === 'all'
  if (filter.value === 'shaky')
    return getPrepMark(route) === 'shaky'
  if (filter.value === 'todo')
    return !getPrepMark(route)
  return true
}

// With a filter on, chapters without a matching slide are left out
const visibleChapters = computed(() => filter.value === 'all'
  ? chapters.value
  : chapters.value.filter(chapter => chapter.routes.some(matchesFilter)))

function chapterStats(chapter: Chapter) {
  const presented = chapter.routes.filter(isPresented)
  let ok = 0
  let shaky = 0
  let min = 0
  const fresh = chapter.routes.filter(route => isSlideNew(route) && (isPresented(route) || showReference.value)).length
  for (const route of presented) {
    const m = getPrepMark(route)
    if (m === 'ok')
      ok++
    else if (m === 'shaky')
      shaky++
    min += getPrepMinutes(route)
  }
  return { total: presented.length, ok, shaky, min, fresh }
}

const overall = computed(() => {
  let total = 0
  let ok = 0
  let shaky = 0
  let withoutPrep = 0
  let fresh = 0
  const freshWithoutPrep: SlideRoute[] = []
  for (const route of slides.value) {
    if (!isPresented(route))
      continue
    total++
    if (isSlideNew(route)) {
      fresh++
      if (!prepBySlide.value.has(route.no))
        freshWithoutPrep.push(route)
    }
    const m = getPrepMark(route)
    if (m === 'ok')
      ok++
    else if (m === 'shaky')
      shaky++
    if (!prepBySlide.value.has(route.no))
      withoutPrep++
  }
  return { total, ok, shaky, withoutPrep, fresh, freshWithoutPrep }
})

const outline = ref<HTMLElement>()
watch(currentSlideNo, async () => {
  await nextTick()
  outline.value?.querySelector('.prep-row.current')?.scrollIntoView({ block: 'nearest' })
}, { immediate: true })

// --- Time budget -------------------------------------------------------------

const day = computed(() => {
  const days = prepPlan.value.days
  return days.find(d => d.day === plan.value?.day) ?? days[0]
})

const budget = computed(() => {
  const d = day.value
  const net = prepDeckOptions.value.dayNet
  if (!d)
    return undefined
  const level = prepDeliveryLevel.value
  const planned = d.core + (level !== 'core' ? d.optional : 0) + (level === 'full' ? d.ifTime : 0)
  const all = d.core + d.optional + d.ifTime
  const scale = Math.max(net, all) * 1.04
  return {
    ...d,
    net,
    planned,
    delta: planned - net,
    pct: (value: number) => `${(value / scale) * 100}%`,
  }
})

// --- Rehearsal ----------------------------------------------------------------

const revealed = ref(false)
const openAnswers = ref(new Set<number>())
const enteredAt = ref(Date.now())
const now = useTimestamp({ interval: 1000 })
const elapsed = computed(() => Math.max(0, Math.round((now.value - enteredAt.value) / 1000)))
const covered = computed(() => prepRehearsing.value && !revealed.value)
const lastTime = computed(() => prepTimes.value[getPrepKey(currentSlideRoute.value)])

watch(currentSlideNo, () => {
  revealed.value = false
  openAnswers.value = new Set()
  enteredAt.value = Date.now()
})
watch(prepRehearsing, () => {
  revealed.value = false
  enteredAt.value = Date.now()
})

function formatSeconds(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

function reveal() {
  if (!covered.value)
    return
  revealed.value = true
  const key = getPrepKey(currentSlideRoute.value)
  if (key)
    prepTimes.value = { ...prepTimes.value, [key]: elapsed.value }
}

function setMark(value: PrepMark | undefined) {
  const route = currentSlideRoute.value
  setPrepMark(route, getPrepMark(route) === value ? undefined : value)
  // A verdict closes the slide; clearing a mark stays on it
  if (value && getPrepMark(route) === value)
    nextSlide()
}

function toggleAnswer(index: number) {
  const set = new Set(openAnswers.value)
  if (set.has(index))
    set.delete(index)
  else
    set.add(index)
  openAnswers.value = set
}

function goNextOpen() {
  const wanted = (route: SlideRoute) => isPresented(route)
    && (filter.value === 'new'
      ? isSlideNew(route)
      : filter.value === 'todo' ? !getPrepMark(route) : getPrepMark(route) === 'shaky')
  const after = slides.value.filter(r => r.no > currentSlideNo.value && wanted(r))
  const target = after[0] ?? slides.value.find(wanted)
  if (target)
    go(target.no)
}

function cycleLevel() {
  const index = prepDeliveryLevels.findIndex(l => l.value === prepDeliveryLevel.value)
  prepDeliveryLevel.value = prepDeliveryLevels[(index + 1) % prepDeliveryLevels.length].value
}

function openSidecar() {
  const path = getPrepSidecarPath(currentSlideRoute.value)
  if (path)
    fetch(`/__open-in-editor?file=${encodeURIComponent(path)}`)
}

const keysEnabled = computed(() => !isInputting.value && !showOverview.value && !showModuleOverview.value && !showGotoDialog.value)
function onKey(key: string | string[], fn: () => void) {
  onKeyStroke(key, (event) => {
    if (!keysEnabled.value || event.metaKey || event.ctrlKey || event.altKey || event.repeat)
      return
    event.preventDefault()
    fn()
  })
}
onKey('r', () => prepRehearsing.value = !prepRehearsing.value)
onKey('Enter', reveal)
onKey('1', () => setMark('ok'))
onKey('2', () => setMark('shaky'))
onKey('0', () => setMark(undefined))
onKey('n', goNextOpen)
onKey('t', cycleLevel)
onKey('e', openSidecar)

const statusClass = (s: PrepStatus) => `prep-s-${s}`

// The view speaks the deck's language: German for a German deck, English otherwise
const german = String((configs as any).podium?.language ?? (configs as any).htmlAttrs?.lang ?? '').toLowerCase().startsWith('de')
function L(en: string, de: string) {
  return german ? de : en
}
const statusLabelsDe: Record<PrepStatus, string> = {
  'core': 'Kern',
  'optional': 'Optional',
  'if-time': 'Wenn Zeit',
  'reference': 'Nachschlagen',
  'solution': 'Lösung',
}
function statusLabel(s: PrepStatus) {
  return german ? statusLabelsDe[s] : prepStatusLabels[s]
}
const levelLabelsDe: Record<string, [label: string, hint: string]> = {
  'full': ['Alles', 'Jede Folie zeigen, die nicht übersprungen ist'],
  'no-if-time': ['Ohne Extras', 'Die „Wenn Zeit“-Folien auslassen'],
  'core': ['Kern', 'Optionale und „Wenn Zeit“-Folien auslassen'],
}
const showHelp = ref(false)

onMounted(() => document.documentElement.classList.add('slidev-prep'))
onUnmounted(() => document.documentElement.classList.remove('slidev-prep'))
</script>

<template>
  <div class="prep-root" :class="{ rehearsing: prepRehearsing }">
    <header class="prep-top">
      <div class="prep-brand">
        <div class="prep-brand-icon">
          <div class="i-carbon:education" />
        </div>
        <div class="prep-brand-text">
          <strong>{{ L('Preparation', 'Vorbereitung') }}</strong>
          <span :title="prepStateOnDisk ? L('Marks are saved to disk in .prep-state', 'Markierungen liegen auf der Platte in .prep-state') : L('Marks are kept in this browser only', 'Markierungen liegen nur in diesem Browser')">
            {{ overall.ok }} {{ L('of', 'von') }} {{ overall.total }} {{ L('confident', 'sicher') }}<template v-if="overall.shaky"> · {{ overall.shaky }} {{ L('shaky', 'unsicher') }}</template><template v-if="overall.fresh"> · {{ overall.fresh }} {{ L('new', 'neu') }}</template>
            <i v-if="prepStateOnDisk" class="i-carbon:save prep-disk" />
          </span>
        </div>
      </div>

      <div v-if="budget && prepHasPlan" class="prep-budget" :class="{ over: budget.delta > 0 }">
        <div class="prep-budget-head">
          <span class="prep-budget-day">{{ L('Day', 'Tag') }} {{ budget.day }}</span>
          <span>{{ formatPrepMinutes(budget.planned) }} {{ L('planned of', 'geplant von') }} {{ formatPrepMinutes(budget.net) }}</span>
          <span class="prep-budget-delta">
            <template v-if="budget.delta > 0">{{ Math.round(budget.delta) }} {{ L('min over', 'min zu viel') }}</template>
            <template v-else>{{ Math.round(-budget.delta) }} {{ L('min spare', 'min Luft') }}</template>
          </span>
        </div>
        <div class="prep-budget-bar" :title="`Core ${Math.round(budget.core)} · optional ${Math.round(budget.optional)} · if time ${Math.round(budget.ifTime)} minutes`">
          <div class="prep-seg prep-s-core" :style="{ width: budget.pct(budget.core) }" />
          <div
            class="prep-seg prep-s-optional"
            :class="{ off: prepDeliveryLevel === 'core' }"
            :style="{ width: budget.pct(budget.optional) }"
          />
          <div
            class="prep-seg prep-s-if-time"
            :class="{ off: prepDeliveryLevel !== 'full' }"
            :style="{ width: budget.pct(budget.ifTime) }"
          />
          <div class="prep-budget-limit" :style="{ left: budget.pct(budget.net) }" />
        </div>
      </div>

      <div class="prep-actions">
        <div class="prep-segment" title="What the presenter view steps through (T)">
          <button
            v-for="level in prepDeliveryLevels"
            :key="level.value"
            :class="{ active: prepDeliveryLevel === level.value }"
            :title="german ? levelLabelsDe[level.value][1] : level.hint"
            @click="prepDeliveryLevel = level.value"
          >
            {{ german ? levelLabelsDe[level.value][0] : level.label }}
          </button>
        </div>
        <button class="prep-btn" :class="{ active: prepRehearsing }" title="Rehearse: hide the material until you have said it (R)" @click="prepRehearsing = !prepRehearsing">
          <div class="i-carbon:microphone" />
          {{ L('Rehearse', 'Proben') }}
        </button>
        <button class="prep-btn icon" title="Keys" @click="showHelp = !showHelp">
          <div class="i-carbon:keyboard" />
        </button>
        <button class="prep-btn" title="Back to the slides (P)" @click="togglePrep">
          <div class="i-carbon:presentation-file" />
          {{ L('Slides', 'Folien') }}
        </button>
      </div>
    </header>

    <aside ref="outline" class="prep-outline">
      <div class="prep-filter">
        <button :class="{ active: filter === 'all' }" @click="filter = 'all'">
          {{ L('All', 'Alle') }}
        </button>
        <button :class="{ active: filter === 'todo' }" @click="filter = 'todo'">
          {{ L('Open', 'Offen') }}
        </button>
        <button :class="{ active: filter === 'shaky' }" @click="filter = 'shaky'">
          {{ L('Shaky', 'Unsicher') }}
        </button>
        <button v-if="slideAgesAvailable" :class="{ active: filter === 'new' }" title="Slides added recently, from the git history" @click="filter = 'new'">
          {{ L('New', 'Neu') }}
        </button>
        <button class="prep-filter-ref" :class="{ active: showReference }" title="Show skipped reference slides" @click="showReference = !showReference">
          <div class="i-carbon:book" />
        </button>
      </div>

      <label v-if="slideAgesAvailable && (filter === 'new' || overall.fresh)" class="prep-recent">
        <span>{{ L('New means added in the last', 'Neu heißt: hinzugefügt in den letzten') }}</span>
        <select v-model.number="slideRecentDays">
          <option v-for="days in slideRecentDayOptions" :key="days" :value="days">
            {{ days }} {{ L('days', 'Tagen') }}
          </option>
        </select>
      </label>

      <section v-for="chapter in visibleChapters" :key="chapter.id" class="prep-chapter" :class="{ current: chapter === currentChapter }">
        <button class="prep-chapter-head" @click="toggleChapter(chapter.id)">
          <div class="i-carbon:chevron-right prep-chevron" :class="{ open: expanded.has(chapter.id) }" />
          <span class="prep-chapter-title">{{ chapter.title }}</span>
          <span class="prep-chapter-meta">
            <span v-if="chapterStats(chapter).fresh" class="prep-new-count" title="New slides in this chapter">{{ chapterStats(chapter).fresh }} {{ L('new', 'neu') }}</span>
            <template v-if="chapterStats(chapter).shaky"><i class="prep-dot prep-m-shaky" />{{ chapterStats(chapter).shaky }}</template>
            <i class="prep-dot prep-m-ok" />{{ chapterStats(chapter).ok }}/{{ chapterStats(chapter).total }}
          </span>
        </button>
        <div v-if="expanded.has(chapter.id)" class="prep-rows">
          <template v-for="route in chapter.routes" :key="route.no">
            <div v-if="partHeading(chapter, route)" class="prep-part">
              <span>{{ partHeading(chapter, route)!.name }}</span>
              <small>{{ partHeading(chapter, route)!.slides.length }}</small>
            </div>
            <button
              v-if="matchesFilter(route) || route.no === currentSlideNo"
              class="prep-row"
              :class="[
                statusClass(getPrepStatus(route)),
                { current: route.no === currentSlideNo, out: prepSessionSkipped.has(route.no) },
              ]"
              @click="go(route.no)"
            >
              <i class="prep-tier-dot" :title="statusLabel(getPrepStatus(route))" />
              <span class="prep-row-title">{{ titleOf(route) }}</span>
              <span v-if="isSlideNew(route)" class="prep-new" :title="`Added ${formatSlideAge(slideAges.get(route.no)?.added)}`">{{ L('new', 'neu') }}</span>
              <i v-else-if="isSlideEdited(route)" class="prep-edited" :title="`Edited ${formatSlideAge(slideAges.get(route.no)?.changed)}`" />
              <span v-if="isPresented(route)" class="prep-row-min">{{ getPrepMinutes(route) }}′</span>
              <div v-if="getPrepMark(route) === 'ok'" class="i-carbon:checkmark-filled prep-m-ok-text" />
              <div v-else-if="getPrepMark(route) === 'shaky'" class="i-carbon:warning-alt-filled prep-m-shaky-text" />
            </button>
          </template>
        </div>
      </section>

      <div v-if="prepLoaded && (prepOrphans.length || (prepHasPlan && overall.withoutPrep) || overall.freshWithoutPrep.length || prepFiles.some(f => f.error))" class="prep-issues">
        <p v-for="file in prepFiles.filter(f => f.error)" :key="file.path">
          <strong>{{ file.path }}</strong> {{ L('cannot be read:', 'lässt sich nicht lesen:') }} {{ file.error }}
        </p>
        <details v-if="overall.freshWithoutPrep.length">
          <summary>{{ overall.freshWithoutPrep.length }} {{ L(overall.freshWithoutPrep.length === 1 ? 'new slide has no entry' : 'new slides have no entry', overall.freshWithoutPrep.length === 1 ? 'neue Folie ohne Eintrag' : 'neue Folien ohne Eintrag') }}</summary>
          <ul>
            <li v-for="route in overall.freshWithoutPrep" :key="route.no">
              <a href="#" @click.prevent="go(route.no)">{{ titleOf(route) }}</a> <span>{{ String(route.meta?.slide?.filepath ?? '').split('/').pop() }}</span>
            </li>
          </ul>
        </details>
        <p v-if="prepHasPlan && overall.withoutPrep">
          {{ overall.withoutPrep }} {{ L(overall.withoutPrep === 1 ? 'presented slide has no entry.' : 'presented slides have no entry.', overall.withoutPrep === 1 ? 'gezeigte Folie ohne Eintrag.' : 'gezeigte Folien ohne Eintrag.') }}
        </p>
        <details v-if="prepOrphans.length">
          <summary>{{ prepOrphans.length }} {{ L(prepOrphans.length === 1 ? 'entry matches no slide' : 'entries match no slide', prepOrphans.length === 1 ? 'Eintrag passt zu keiner Folie' : 'Einträge passen zu keiner Folie') }}</summary>
          <ul>
            <li v-for="(orphan, index) in prepOrphans" :key="index">
              {{ orphan.entry.title }} <span>{{ orphan.file.path.split('/').pop() }}</span>
            </li>
          </ul>
        </details>
      </div>
    </aside>

    <main class="prep-stage">
      <div class="prep-slide-frame">
        <SlideContainer class="prep-slide" is-main>
          <SlidesShow render-context="slide" />
        </SlideContainer>
      </div>
      <div class="prep-stagebar">
        <button class="prep-btn icon" :disabled="!hasPrev" title="Back" @click="prev">
          <div class="i-carbon:arrow-left" />
        </button>
        <button class="prep-btn icon" :disabled="!hasNext" title="Next" @click="next">
          <div class="i-carbon:arrow-right" />
        </button>
        <ClicksSlider
          :key="currentSlideNo"
          :clicks-context="getPrimaryClicks(currentSlideRoute)"
          class="prep-clicks"
        />
        <span class="prep-no">{{ currentSlideNo }}<small> / {{ slides.length }}</small></span>
      </div>
    </main>

    <aside class="prep-panel">
      <div class="prep-head">
        <div class="prep-head-top">
          <span class="prep-chip" :class="statusClass(status)">{{ statusLabel(status) }}</span>
          <span v-if="leftOut" class="prep-chip prep-chip-out" title="The delivery level passes over this slide">{{ L('left out today', 'heute ausgelassen') }}</span>
          <span v-if="isNew" class="prep-chip prep-chip-new" title="From the git history of the deck file">{{ L('New', 'Neu') }} · {{ formatSlideAge(age?.added) }}</span>
          <span v-else-if="isEdited" class="prep-chip prep-chip-edited" title="From the git history of the deck file">{{ L('Edited', 'Geändert') }} · {{ formatSlideAge(age?.changed) }}</span>
          <span v-if="plan?.block" class="prep-head-block">{{ plan.block }}</span>
          <span v-if="currentPlace.submodule" class="prep-head-block" :title="L('Part of the module', 'Teil des Moduls')">{{ currentPlace.module?.name }} › {{ currentPlace.submodule.name }}</span>
        </div>
        <h1>{{ titleOf(currentSlideRoute) }}</h1>
        <div class="prep-facts">
          <span v-if="status !== 'reference' && status !== 'solution'" title="Planned minutes">
            <div class="i-carbon:time" />{{ minutes }} min
          </span>
          <span v-if="prepHasPlan && plan && plan.minutes" title="Where the plan puts this slide at the chosen delivery level">
            <div class="i-carbon:calendar" />{{ L('Day', 'Tag') }} {{ plan.day }} · {{ formatPrepClock(plan.at) }}
          </span>
          <span v-if="prepRehearsing" class="prep-stopwatch" :class="{ late: elapsed > minutes * 60 }" title="Time on this slide">
            <div class="i-carbon:timer" />{{ formatSeconds(elapsed) }}
          </span>
          <span v-else-if="lastTime != null" title="Talking time of the last rehearsal">
            <div class="i-carbon:timer" />{{ L('last', 'zuletzt') }} {{ formatSeconds(lastTime) }}
          </span>
        </div>
      </div>

      <div class="prep-marks">
        <button class="prep-mark prep-m-ok" :class="{ active: mark === 'ok' }" title="I can teach this, go to the next slide (1)" @click="setMark('ok')">
          <div class="i-carbon:checkmark-filled" />
          {{ L('Confident', 'Sicher') }}
        </button>
        <button class="prep-mark prep-m-shaky" :class="{ active: mark === 'shaky' }" title="I need another look, go to the next slide (2)" @click="setMark('shaky')">
          <div class="i-carbon:warning-alt-filled" />
          {{ L('Shaky', 'Unsicher') }}
        </button>
      </div>

      <button v-if="covered" class="prep-cover" @click="reveal">
        <div class="i-carbon:microphone prep-cover-icon" />
        <strong>{{ L('Say it aloud.', 'Laut sagen.') }}</strong>
        <span>{{ L('Then press Enter to compare with the material.', 'Dann Enter drücken und mit dem Material vergleichen.') }}</span>
      </button>

      <template v-else>
        <section v-if="entry?.say" class="prep-card prep-card-say">
          <h2><div class="i-carbon:chat" />{{ L('Say this', 'Das sagen') }}</h2>
          <p>{{ entry.say }}</p>
        </section>

        <section v-if="entry?.ask" class="prep-card">
          <h2><div class="i-carbon:group" />{{ L('Ask the group', 'Frage an die Gruppe') }}</h2>
          <p>{{ entry.ask }}</p>
        </section>

        <section v-if="entry?.watch" class="prep-card prep-card-watch">
          <h2><div class="i-carbon:warning" />{{ L('Watch out', 'Achtung') }}</h2>
          <p>{{ entry.watch }}</p>
        </section>

        <section v-if="entry?.lab" class="prep-card prep-card-lab">
          <h2>
            <div class="i-carbon:chemistry" />{{ L('Lab', 'Labor') }}
            <small v-if="entry.lab.minutes">{{ entry.lab.minutes }} min</small>
          </h2>
          <p v-if="entry.lab.goal">
            {{ entry.lab.goal }}
          </p>
          <template v-if="entry.lab.checkpoints?.length">
            <h3>{{ L('Checkpoints', 'Kontrollpunkte') }}</h3>
            <ol class="prep-checkpoints">
              <li v-for="(item, index) in entry.lab.checkpoints" :key="index">
                {{ item }}
              </li>
            </ol>
          </template>
          <template v-if="entry.lab.failures?.length">
            <h3>{{ L('Typical failures', 'Typische Probleme') }}</h3>
            <ul>
              <li v-for="(item, index) in entry.lab.failures" :key="index">
                {{ item }}
              </li>
            </ul>
          </template>
          <template v-if="entry.lab.behind">
            <h3>{{ L('If someone is behind', 'Wer zurückliegt') }}</h3>
            <p>{{ entry.lab.behind }}</p>
          </template>
          <template v-if="entry.lab.fallback">
            <h3>{{ L('Fallback', 'Ausweichplan') }}</h3>
            <p>{{ entry.lab.fallback }}</p>
          </template>
          <template v-if="entry.lab.debrief">
            <h3>{{ L('Debrief', 'Nachbesprechung') }}</h3>
            <p>{{ entry.lab.debrief }}</p>
          </template>
        </section>

        <section v-if="entry?.qa?.length" class="prep-card">
          <h2><div class="i-carbon:help" />{{ L('Likely questions', 'Wahrscheinliche Fragen') }}</h2>
          <div v-for="(item, index) in entry.qa" :key="index" class="prep-qa" :class="{ open: openAnswers.has(index) }">
            <button @click="toggleAnswer(index)">
              <div class="i-carbon:chevron-right prep-chevron" :class="{ open: openAnswers.has(index) }" />
              {{ item.q }}
            </button>
            <p v-if="item.a && openAnswers.has(index)">
              {{ item.a }}
            </p>
          </div>
        </section>

        <section v-if="entry?.more" class="prep-card">
          <h2><div class="i-carbon:book" />{{ L('Background', 'Hintergrund') }}</h2>
          <p class="prep-more">
            {{ entry.more }}
          </p>
        </section>

        <section v-if="currentChapter?.story" class="prep-card prep-card-story">
          <h2><div class="i-carbon:roadmap" />{{ L('Chapter storyline', 'Roter Faden des Kapitels') }}</h2>
          <p>{{ currentChapter.story }}</p>
        </section>

        <section v-if="noteHtml" class="prep-card prep-card-notes">
          <details>
            <summary><div class="i-carbon:document" />{{ L('Speaker notes', 'Sprechernotizen') }} <small>{{ L('printed in the handout', 'stehen im Handout') }}</small></summary>
            <NoteDisplay :note-html="noteHtml" :clicks-context="clicksContext" class="prep-notes" />
          </details>
        </section>

        <div v-if="prepLoaded && !hasMaterial" class="prep-empty">
          <p>{{ L('No preparation material for this slide yet.', 'Zu dieser Folie gibt es noch kein Material.') }}</p>
        </div>
      </template>

      <button class="prep-edit" title="Open the sidecar file of this chapter in the editor (E)" @click="openSidecar">
        <div class="i-carbon:edit" />
        {{ L('Edit the material of this chapter', 'Material dieses Kapitels bearbeiten') }}
      </button>
    </aside>

    <div v-if="showHelp" class="prep-help" @click="showHelp = false">
      <div class="prep-help-box" @click.stop>
        <h2>{{ L('Keys', 'Tasten') }}</h2>
        <dl>
          <dt>← →</dt><dd>{{ L('Step through clicks and slides', 'Durch Klicks und Folien gehen') }}</dd>
          <dt>P</dt><dd>{{ L('Back to the slides, and from there into preparation', 'Zurück zu den Folien und von dort in die Vorbereitung') }}</dd>
          <dt>R</dt><dd>{{ L('Rehearsal on or off', 'Probe ein oder aus') }}</dd>
          <dt>Enter</dt><dd>{{ L('Reveal the material in a rehearsal', 'In der Probe das Material aufdecken') }}</dd>
          <dt>1 · 2 · 0</dt><dd>{{ L('Confident or shaky and on to the next slide; 0 clears the mark', 'Sicher oder unsicher und weiter zur nächsten Folie; 0 löscht die Markierung') }}</dd>
          <dt>N</dt><dd>{{ L('Next shaky slide (next open or new one with that filter on)', 'Nächste unsichere Folie (mit dem Filter die nächste offene oder neue)') }}</dd>
          <dt>T</dt><dd>{{ L('Delivery level: full, no extras, core', 'Umfang: alles, ohne Extras, Kern') }}</dd>
          <dt>E</dt><dd>{{ L('Open the material of the chapter in the editor', 'Material des Kapitels im Editor öffnen') }}</dd>
          <dt>O · G</dt><dd>{{ L('Slide overview, go to slide', 'Folienübersicht, zu Folie springen') }}</dd>
        </dl>
      </div>
    </div>

    <Controls />
  </div>
</template>

<style>
.prep-root {
  --p-bg: #f3f4f7;
  --p-surface: #ffffff;
  --p-raised: #f8f9fb;
  --p-line: rgba(15, 23, 42, 0.1);
  --p-text: #14171f;
  --p-dim: #667085;
  --p-accent: #3b6cf6;
  --p-core: #3b6cf6;
  --p-optional: #e08a00;
  --p-if-time: #8b5cf6;
  --p-reference: #98a2b3;
  --p-solution: #0e9f8e;
  --p-ok: #16a34a;
  --p-shaky: #ea580c;
  --p-new: #db2777;
  --p-shadow: 0 1px 2px rgba(15, 23, 42, 0.06), 0 8px 24px -12px rgba(15, 23, 42, 0.18);

  position: fixed;
  inset: 0;
  display: grid;
  grid-template-columns: 280px minmax(0, 1fr) minmax(340px, 30vw);
  grid-template-rows: max-content minmax(0, 1fr);
  grid-template-areas: 'top top top' 'outline stage panel';
  background: var(--p-bg);
  color: var(--p-text);
  font-family:
    ui-sans-serif,
    system-ui,
    -apple-system,
    'Segoe UI',
    sans-serif;
  font-size: 14px;
  line-height: 1.45;
}
html.dark .prep-root {
  --p-bg: #0e1014;
  --p-surface: #171a21;
  --p-raised: #1e222b;
  --p-line: rgba(255, 255, 255, 0.1);
  --p-text: #e7eaf0;
  --p-dim: #98a2b3;
  --p-accent: #7c9bff;
  --p-core: #7c9bff;
  --p-optional: #f5b041;
  --p-if-time: #b197fc;
  --p-reference: #6b7280;
  --p-solution: #2dd4bf;
  --p-ok: #4ade80;
  --p-shaky: #fb923c;
  --p-new: #f472b6;
  --p-shadow: 0 1px 2px rgba(0, 0, 0, 0.4), 0 10px 30px -14px rgba(0, 0, 0, 0.7);
}
.prep-root button {
  font: inherit;
  color: inherit;
  cursor: pointer;
}
.prep-root button:disabled {
  opacity: 0.35;
  cursor: default;
}

/* Top bar */
.prep-top {
  grid-area: top;
  display: flex;
  align-items: center;
  gap: 24px;
  padding: 10px 16px;
  background: var(--p-surface);
  border-bottom: 1px solid var(--p-line);
}
.prep-brand {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 248px;
}
.prep-brand-icon {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: var(--radius-10, 10px);
  font-size: 19px;
  color: #fff;
  background: linear-gradient(135deg, var(--p-accent), var(--p-if-time));
}
.prep-brand-text {
  display: flex;
  flex-direction: column;
  line-height: 1.2;
}
.prep-brand-text span {
  font-size: 12px;
  color: var(--p-dim);
}
.prep-budget {
  flex: 1;
  min-width: 0;
  max-width: 720px;
}
.prep-budget-head {
  display: flex;
  gap: 12px;
  align-items: baseline;
  font-size: 12px;
  color: var(--p-dim);
  margin-bottom: 5px;
}
.prep-budget-day {
  font-weight: 600;
  color: var(--p-text);
}
.prep-budget-delta {
  margin-left: auto;
  padding: 1px 8px;
  border-radius: var(--radius-pill, 999px);
  font-weight: 600;
  color: var(--p-ok);
  background: color-mix(in srgb, var(--p-ok) 14%, transparent);
}
.prep-budget.over .prep-budget-delta {
  color: var(--p-shaky);
  background: color-mix(in srgb, var(--p-shaky) 16%, transparent);
}
.prep-budget-bar {
  position: relative;
  display: flex;
  gap: 2px;
  height: 8px;
  border-radius: var(--radius-pill, 999px);
  background: var(--p-raised);
  border: 1px solid var(--p-line);
  overflow: visible;
}
.prep-seg {
  height: 100%;
  border-radius: var(--radius-pill, 999px);
  transition:
    width 0.3s,
    opacity 0.3s;
}
.prep-seg.prep-s-core {
  background: var(--p-core);
}
.prep-seg.prep-s-optional {
  background: var(--p-optional);
}
.prep-seg.prep-s-if-time {
  background: var(--p-if-time);
}
.prep-seg.off {
  opacity: 0.22;
}
.prep-budget-limit {
  position: absolute;
  top: -4px;
  bottom: -4px;
  width: 2px;
  border-radius: var(--radius-2, 2px);
  background: var(--p-text);
}
.prep-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}
.prep-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  border-radius: var(--radius-8, 8px);
  border: 1px solid var(--p-line);
  background: var(--p-surface);
  font-weight: 500;
  transition:
    background 0.15s,
    border-color 0.15s;
}
.prep-btn.icon {
  width: 32px;
  padding: 0;
  justify-content: center;
}
.prep-btn:hover:not(:disabled) {
  background: var(--p-raised);
}
.prep-btn.active {
  color: #fff;
  background: var(--p-accent);
  border-color: var(--p-accent);
}
.prep-segment,
.prep-filter {
  display: inline-flex;
  padding: 2px;
  gap: 2px;
  border-radius: var(--radius-8, 9px);
  border: 1px solid var(--p-line);
  background: var(--p-raised);
}
.prep-segment button,
.prep-filter button {
  height: 26px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--radius-6, 7px);
  background: transparent;
  font-size: 13px;
  color: var(--p-dim);
}
.prep-segment button.active,
.prep-filter button.active {
  color: var(--p-text);
  background: var(--p-surface);
  box-shadow: var(--design-shadow, 0 1px 2px rgba(15, 23, 42, 0.15));
}

/* Outline */
.prep-outline {
  grid-area: outline;
  overflow-y: auto;
  padding: 12px 10px 24px;
  border-right: 1px solid var(--p-line);
  background: var(--p-surface);
}
.prep-filter {
  display: flex;
  margin-bottom: 10px;
}
.prep-filter button {
  flex: 1;
}
.prep-filter .prep-filter-ref {
  flex: 0 0 30px;
  padding: 0;
  display: grid;
  place-items: center;
}
.prep-chapter {
  margin-bottom: 2px;
}
.prep-chapter-head {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 7px 6px;
  border: 0;
  border-radius: var(--radius-8, 8px);
  background: transparent;
  text-align: left;
  font-weight: 600;
}
.prep-chapter-head:hover {
  background: var(--p-raised);
}
.prep-chapter-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.prep-chapter-meta {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  font-weight: 500;
  color: var(--p-dim);
  font-variant-numeric: tabular-nums;
}
.prep-chevron {
  flex: none;
  font-size: 13px;
  color: var(--p-dim);
  transition: transform 0.15s;
}
.prep-chevron.open {
  transform: rotate(90deg);
}
.prep-dot {
  display: inline-block;
  width: 7px;
  height: 7px;
  border-radius: var(--radius-round, 50%);
  margin-left: 4px;
}
.prep-dot.prep-m-ok {
  background: var(--p-ok);
}
.prep-dot.prep-m-shaky {
  background: var(--p-shaky);
}
.prep-m-ok-text {
  color: var(--p-ok);
}
.prep-m-shaky-text {
  color: var(--p-shaky);
}
.prep-rows {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 2px 0 8px 12px;
}
.prep-part {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin: 8px 8px 2px;
  padding-bottom: 3px;
  border-bottom: 1px solid var(--p-line);
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--p-dim);
}
.prep-part span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.prep-part small {
  font-weight: 400;
  letter-spacing: 0;
}
.prep-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 8px;
  border: 1px solid transparent;
  border-radius: var(--radius-6, 7px);
  background: transparent;
  text-align: left;
  font-size: 13px;
}
.prep-row:hover {
  background: var(--p-raised);
}
.prep-row.current {
  background: color-mix(in srgb, var(--p-accent) 12%, transparent);
  border-color: color-mix(in srgb, var(--p-accent) 45%, transparent);
  font-weight: 600;
}
.prep-row.out .prep-row-title,
.prep-row.prep-s-reference .prep-row-title,
.prep-row.prep-s-solution .prep-row-title {
  color: var(--p-dim);
}
.prep-row.out .prep-row-title {
  text-decoration: line-through;
  text-decoration-color: var(--p-line);
}
.prep-row-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.prep-row-min {
  font-size: 11px;
  color: var(--p-dim);
  font-variant-numeric: tabular-nums;
}
.prep-tier-dot {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: var(--radius-round, 50%);
  background: var(--p-tier);
}
.prep-s-core {
  --p-tier: var(--p-core);
}
.prep-s-optional {
  --p-tier: var(--p-optional);
}
.prep-s-if-time {
  --p-tier: var(--p-if-time);
}
.prep-s-reference {
  --p-tier: var(--p-reference);
}
.prep-s-solution {
  --p-tier: var(--p-solution);
}
.prep-issues {
  margin-top: 14px;
  padding: 10px 12px;
  border-radius: var(--radius-10, 10px);
  border: 1px solid var(--design-card-border, color-mix(in srgb, var(--p-shaky) 40%, transparent));
  background: var(--design-card-fill, color-mix(in srgb, var(--p-shaky) 8%, transparent));
  font-size: 12px;
}
.prep-issues p {
  margin: 0 0 4px;
}
.prep-issues summary {
  cursor: pointer;
}
.prep-issues ul {
  margin: 6px 0 0;
  padding-left: 16px;
}
.prep-issues li span {
  color: var(--p-dim);
}

.prep-disk {
  display: inline-block;
  vertical-align: -2px;
  margin-left: 4px;
  color: var(--p-ok);
}
.prep-recent {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  margin: -2px 2px 10px;
  font-size: 12px;
  color: var(--p-dim);
}
.prep-recent select {
  padding: 2px 6px;
  border-radius: 6px;
  border: 1px solid var(--p-line);
  background: var(--p-raised);
  color: var(--p-text);
  font: inherit;
}
.prep-new,
.prep-new-count {
  flex: none;
  padding: 0 6px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  line-height: 16px;
  color: var(--p-new);
  border: 1px solid color-mix(in srgb, var(--p-new) 50%, transparent);
  background: color-mix(in srgb, var(--p-new) 14%, transparent);
}
.prep-edited {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  border: 1.5px solid var(--p-new);
}
.prep-chip-new {
  --p-tier: var(--p-new);
}
.prep-chip-edited {
  --p-tier: var(--p-dim);
}
.prep-more {
  white-space: pre-line;
}

/* Stage */
.prep-stage {
  grid-area: stage;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  padding: 18px 20px 12px;
  gap: 12px;
}
.prep-slide-frame {
  flex: 1;
  min-height: 0;
  display: flex;
  border-radius: var(--radius-14, 14px);
  overflow: hidden;
  border: 1px solid var(--p-line);
  box-shadow: var(--design-shadow, var(--p-shadow));
  background: #000;
}
.prep-slide {
  flex: 1;
  min-width: 0;
  min-height: 0;
}
.prep-stagebar {
  display: flex;
  align-items: center;
  gap: 8px;
}
.prep-clicks {
  flex: 1;
  min-width: 0;
}
.prep-no {
  font-size: 15px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.prep-no small {
  font-weight: 400;
  color: var(--p-dim);
}

/* Panel */
.prep-panel {
  grid-area: panel;
  overflow-y: auto;
  padding: 18px 18px 28px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  border-left: 1px solid var(--p-line);
  background: var(--p-surface);
}
.prep-head-top {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.prep-head-block {
  font-size: 12px;
  color: var(--p-dim);
}
.prep-head h1 {
  margin: 8px 0 8px;
  font-size: 21px;
  line-height: 1.25;
  font-weight: 650;
  letter-spacing: -0.01em;
}
.prep-chip {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 10px;
  border-radius: var(--radius-pill, 999px);
  font-size: 12px;
  font-weight: 600;
  color: var(--p-tier);
  border: 1px solid color-mix(in srgb, var(--p-tier) 45%, transparent);
  background: color-mix(in srgb, var(--p-tier) 12%, transparent);
}
.prep-chip-out {
  --p-tier: var(--p-dim);
}
.prep-facts {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 14px;
  font-size: 13px;
  color: var(--p-dim);
}
.prep-facts span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-variant-numeric: tabular-nums;
}
.prep-stopwatch {
  color: var(--p-accent);
  font-weight: 600;
}
.prep-stopwatch.late {
  color: var(--p-shaky);
}
.prep-marks {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.prep-mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 34px;
  border-radius: var(--radius-8, 9px);
  border: 1px solid var(--p-line);
  background: var(--p-raised);
  font-weight: 550;
  color: var(--p-dim);
  transition: all 0.15s;
}
.prep-mark.prep-m-ok:hover,
.prep-mark.prep-m-ok.active {
  color: var(--p-ok);
  border-color: color-mix(in srgb, var(--p-ok) 55%, transparent);
  background: color-mix(in srgb, var(--p-ok) 13%, transparent);
}
.prep-mark.prep-m-shaky:hover,
.prep-mark.prep-m-shaky.active {
  color: var(--p-shaky);
  border-color: color-mix(in srgb, var(--p-shaky) 55%, transparent);
  background: color-mix(in srgb, var(--p-shaky) 13%, transparent);
}
.prep-card {
  padding: 14px 16px;
  border-radius: var(--radius-12, 12px);
  border: 1px solid var(--p-line);
  background: var(--p-raised);
}
.prep-card h2 {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 8px;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--p-dim);
}
.prep-card h2 small {
  margin-left: auto;
  font-size: 12px;
  letter-spacing: 0;
  text-transform: none;
}
.prep-card h3 {
  margin: 12px 0 4px;
  font-size: 12px;
  font-weight: 650;
  color: var(--p-dim);
}
.prep-card p {
  margin: 0;
}
.prep-card ul,
.prep-card ol {
  margin: 0;
  padding-left: 18px;
}
.prep-card ul {
  list-style: disc;
}
.prep-card li {
  margin: 2px 0;
}
.prep-card-say {
  border-color: var(--design-card-border, color-mix(in srgb, var(--p-accent) 40%, transparent));
  background: var(--design-card-fill, color-mix(in srgb, var(--p-accent) 8%, var(--p-surface)));
}
.prep-card-say h2 {
  color: var(--p-accent);
}
.prep-card-say p {
  font-size: 17px;
  line-height: 1.45;
  font-weight: 500;
}
.prep-card-watch {
  border-color: var(--design-card-border, color-mix(in srgb, var(--p-shaky) 40%, transparent));
  background: var(--design-card-fill, color-mix(in srgb, var(--p-shaky) 7%, var(--p-surface)));
}
.prep-card-watch h2 {
  color: var(--p-shaky);
}
.prep-card-lab {
  border-color: var(--design-card-border, color-mix(in srgb, var(--p-solution) 45%, transparent));
  background: var(--design-card-fill, color-mix(in srgb, var(--p-solution) 7%, var(--p-surface)));
}
.prep-card-lab h2 {
  color: var(--p-solution);
}
.prep-checkpoints {
  list-style: none;
  padding: 0 !important;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.prep-checkpoints li {
  margin: 0;
  padding: 3px 10px;
  border-radius: var(--radius-pill, 999px);
  font-size: 12.5px;
  border: 1px solid var(--p-line);
  background: var(--p-surface);
}
.prep-qa {
  border-radius: var(--radius-8, 8px);
}
.prep-qa + .prep-qa {
  margin-top: 4px;
}
.prep-qa button {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  width: 100%;
  padding: 5px 4px;
  border: 0;
  border-radius: var(--radius-6, 6px);
  background: transparent;
  text-align: left;
  font-weight: 550;
}
.prep-qa button .prep-chevron {
  margin-top: 3px;
}
.prep-qa button:hover {
  background: var(--p-surface);
}
.prep-qa p {
  padding: 2px 4px 8px 23px;
  color: var(--p-text);
}
.prep-card-story p {
  color: var(--p-dim);
}
.prep-card-notes summary {
  display: flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--p-dim);
}
.prep-card-notes summary small {
  margin-left: auto;
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0;
  text-transform: none;
}
.prep-notes {
  margin-top: 10px;
  font-size: 13.5px;
  max-width: none;
}
.prep-cover {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 260px;
  padding: 24px;
  border-radius: var(--radius-14, 14px);
  border: 1px dashed color-mix(in srgb, var(--p-accent) 55%, transparent);
  background:
    radial-gradient(120% 90% at 50% 0%, color-mix(in srgb, var(--p-accent) 16%, transparent), transparent 70%),
    var(--p-raised);
  text-align: center;
}
.prep-cover strong {
  font-size: 19px;
}
.prep-cover span {
  color: var(--p-dim);
}
.prep-cover-icon {
  font-size: 30px;
  color: var(--p-accent);
  animation: prep-pulse 1.8s ease-in-out infinite;
}
@keyframes prep-pulse {
  50% {
    transform: scale(1.14);
    opacity: 0.7;
  }
}
@media (prefers-reduced-motion: reduce) {
  .prep-cover-icon {
    animation: none;
  }
}
.prep-empty {
  padding: 18px;
  border-radius: var(--radius-12, 12px);
  border: 1px dashed var(--p-line);
  color: var(--p-dim);
  text-align: center;
}
.prep-empty p {
  margin: 0;
}
.prep-edit {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  align-self: flex-start;
  margin-top: 4px;
  padding: 4px 2px;
  border: 0;
  background: transparent;
  font-size: 12.5px;
  color: var(--p-dim);
}
.prep-edit:hover {
  color: var(--p-accent);
}

/* Keys */
.prep-help {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: grid;
  place-items: center;
  background: rgba(0, 0, 0, 0.45);
}
.prep-help-box {
  width: min(460px, 90vw);
  padding: 20px 24px;
  border-radius: var(--radius-14, 14px);
  border: 1px solid var(--p-line);
  background: var(--p-surface);
  box-shadow: var(--design-shadow, var(--p-shadow));
}
.prep-help-box h2 {
  margin: 0 0 12px;
  font-size: 16px;
}
.prep-help-box dl {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 8px 16px;
  margin: 0;
}
.prep-help-box dt {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12.5px;
  font-weight: 600;
}
.prep-help-box dd {
  margin: 0;
  color: var(--p-dim);
}

@media (max-width: 1100px) {
  .prep-root {
    grid-template-columns: 220px minmax(0, 1fr) 320px;
  }
  .prep-brand {
    min-width: 0;
  }
  .prep-brand-text span {
    display: none;
  }
}
</style>
