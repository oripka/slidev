<script setup lang="ts">
import type { ClicksContext, SlideRoute } from '@slidev/types'
import { useEventListener, useElementSize } from '@vueuse/core'
import { computed, nextTick, ref, shallowRef, watch, watchEffect } from 'vue'
import { createFixedClicks } from '../composables/useClicks'
import { useLiveSlidePreviews } from '../composables/useLiveSlidePreviews'
import { useNav } from '../composables/useNav'
import { CLICKS_MAX } from '../constants'
import { pathPrefix, slideAspect } from '../env'
import { openContextMenu } from '../logic/contextMenu'
import { getSlideModules } from '../logic/modules'
import { currentOverviewPage, overviewRowCount } from '../logic/overview'
import { isScreenshotSupported } from '../logic/screenshot'
import { formatSlideAge, isSlideEdited, isSlideNew, loadSlideAges, slideAges } from '../logic/slide-ages'
import { getSlideFrontmatter, getSlideStory, isParticipantStory, isSlideOutOfSequence, isSlidePrintable, isSlidePrintHidden, isSlideReview, isSlideSkipped, isSlideSolution, useSlideStatusControls } from '../logic/slide-status'
import { describeSuggestion, getSlideSuggestion, hasOpenSuggestion, useSlideSuggestions } from '../logic/slide-suggest'
import { snapshotManager } from '../logic/snapshot'
import { breakpoints, showOverview, windowSize } from '../state'
import DrawingPreview from './DrawingPreview.vue'
import IconButton from './IconButton.vue'
import SlideContainer from './SlideContainer.vue'
import SlideWrapper from './SlideWrapper.vue'

const nav = useNav()
const { currentSlideNo, go: goSlide, slides } = nav
const overviewElement = ref<HTMLElement | null>(null)
const hasOpened = ref(false)
const { register, rendered } = useLiveSlidePreviews(slides, overviewElement, showOverview)
const clicksContexts = new WeakMap<SlideRoute, ClicksContext>()
function getClicksContext(route: SlideRoute) {
  if (!clicksContexts.has(route))
    clicksContexts.set(route, createFixedClicks(route, CLICKS_MAX))
  return clicksContexts.get(route)!
}
const slideStatusControls = useSlideStatusControls()

// Review suggestions (`suggest:` in a slide's frontmatter): a strip under the card with accept
// and reject, and a filter that shows only the slides with an open suggestion.
const suggestions = useSlideSuggestions()
const openSuggestions = computed(() => hasOpened.value ? slides.value.filter(hasOpenSuggestion) : [])
// Views: which slides the overview shows. A view keeps the slides it started with, so a card
// that is decided or re-marked stays in place until the view is chosen again.
type OverviewView = 'all' | 'course' | 'pdf' | 'skipped' | 'optional' | 'solution' | 'changed' | 'suggest'
  | 'stories' | 'mine' | 'participant' | 'public' | 'questions' | 'quiz' | 'labs'
// `group: 'kind'` views filter by what a slide is rather than by its status; the bar sets them apart.
// `group`: the main views are buttons; status and kind views are two dropdowns, so the bar stays one line.
const VIEWS: { key: OverviewView, label: string, title: string, group?: 'status' | 'kind', test: (route: SlideRoute) => boolean }[] = [
  { key: 'all', label: 'All', title: 'Every slide of the deck', test: () => true },
  { key: 'course', label: 'Course', title: 'The presented sequence: no skipped slides, no hidden solutions', test: route => !isSlideOutOfSequence(route) },
  { key: 'pdf', label: 'PDF', title: 'What the participant PDFs contain', test: isSlidePrintable },
  { key: 'skipped', group: 'status', label: 'Skipped', title: 'Slides marked skip', test: isSlideSkipped },
  { key: 'optional', group: 'status', label: 'Optional', title: 'Slides marked optional (deep dive)', test: route => Boolean(getSlideFrontmatter(route).optional) },
  { key: 'solution', group: 'status', label: 'Solutions', title: 'Solution and debrief slides', test: isSlideSolution },
  { key: 'changed', group: 'status', label: 'Changed', title: 'Slides added or edited recently', test: route => isSlideNew(route) || isSlideEdited(route) },
  { key: 'suggest', group: 'status', label: 'Suggestions', title: 'Slides with an open review suggestion', test: hasOpenSuggestion },
  { key: 'stories', label: 'All stories', group: 'kind', title: 'Every scenario and story slide (frontmatter story:)', test: route => Boolean(getSlideStory(route)) },
  { key: 'mine', label: 'My stories', group: 'kind', title: 'The trainer\'s own cases and invented scenarios (story: trainer or invented)', test: route => ['trainer', 'invented'].includes(getSlideStory(route) ?? '') },
  { key: 'participant', label: 'Participant stories', group: 'kind', title: 'Stories participants told (story: participant): trainer editions only, never in participant PDFs', test: isParticipantStory },
  { key: 'public', label: 'Public cases', group: 'kind', title: 'Published cases with an external source (story: public)', test: route => getSlideStory(route) === 'public' },
  { key: 'questions', label: 'Class questions', group: 'kind', title: 'Slides that ask the class (ask:)', test: route => Boolean(getSlideFrontmatter(route).ask) },
  { key: 'quiz', label: 'Quiz', group: 'kind', title: 'Quiz slides and review questions (layout quiz…, review:)', test: route => isSlideReview(route) || String(getSlideFrontmatter(route).layout ?? '').startsWith('quiz') },
  { key: 'labs', label: 'Labs', group: 'kind', title: 'Hands-on lab slides (layout handson)', test: route => getSlideFrontmatter(route).layout === 'handson' },
]
const STORY_LABELS: Record<string, string> = { participant: 'Participant', trainer: 'My story', invented: 'My story · invented', public: 'Public case' }
const mainViews = VIEWS.filter(v => !v.group)
const statusViews = VIEWS.filter(v => v.group === 'status')
const kindViews = VIEWS.filter(v => v.group === 'kind')
const viewGroup = computed(() => VIEWS.find(v => v.key === view.value)?.group)
function pickView(event: Event) {
  const select = event.target as HTMLSelectElement
  setView((select.value || 'all') as OverviewView)
}
const view = ref<OverviewView>('all')
const filterNos = shallowRef<Set<number> | null>(null)
const viewCounts = computed(() => {
  const counts = {} as Record<OverviewView, number>
  for (const v of VIEWS)
    counts[v.key] = hasOpened.value ? slides.value.filter(v.test).length : 0
  return counts
})
const shownSlides = computed(() => filterNos.value ? slides.value.filter(route => filterNos.value!.has(route.no)) : slides.value)
function setView(key: OverviewView) {
  const first = firstVisibleNo()
  view.value = key
  filterNos.value = key === 'all' ? null : new Set(slides.value.filter(VIEWS.find(v => v.key === key)!.test).map(route => route.no))
  nextTick(() => scrollToNo(first, 'auto'))
}
// The slide in the top left corner of the view, and scrolling to the first shown slide from a number on
function firstVisibleNo() {
  const el = overviewElement.value
  if (!el)
    return 1
  const row = Math.max(0, Math.floor((el.scrollTop - paddingTop + rowHeight.value / 2) / rowHeight.value))
  return shownSlides.value[Math.min(shownSlides.value.length - 1, row * rowCount.value)]?.no ?? 1
}
function scrollToNo(no: number, behavior: ScrollBehavior = 'smooth') {
  const list = shownSlides.value
  let pos = list.findIndex(route => route.no >= no)
  if (pos < 0)
    pos = Math.max(0, list.length - 1)
  const top = Math.max(0, paddingTop + Math.floor(pos / rowCount.value) * rowHeight.value - 80)
  if (behavior !== 'smooth')
    scrollTop.value = top
  overviewElement.value?.scrollTo({ top, behavior })
}

// Structure panel: modules and their parts with the number of slides the view shows; a click
// scrolls there. The entry that holds the top of the view is marked.
const OUTLINE_KEY = 'slidev-overview-outline'
const OUTLINE_WIDTH = 264
const showOutline = ref(localStorage.getItem(OUTLINE_KEY) === '1')
watch(showOutline, (on) => {
  localStorage.setItem(OUTLINE_KEY, on ? '1' : '0')
  nextTick(measure)
})
const outlineWidth = computed(() => showOutline.value && !sm.value ? OUTLINE_WIDTH : 0)
const modules = computed(() => hasOpened.value ? getSlideModules(slides.value) : [])
const outline = computed(() => {
  if (!showOutline.value)
    return []
  const shown = shownSlides.value
  const count = (start: number, end: number) => {
    let n = 0
    let first = 0
    for (const route of shown) {
      if (route.no < start || route.no > end)
        continue
      n++
      first ||= route.no
    }
    return { n, first }
  }
  return modules.value.map((m) => {
    const own = count(m.start, m.end)
    return {
      name: m.name || m.slides[0]?.meta?.slide?.title || `Slide ${m.start}`,
      start: m.start,
      end: m.end,
      total: m.slides.length,
      ...own,
      parts: m.submodules.map(p => ({ name: p.name, start: p.start, end: p.end, ...count(p.start, p.end) })).filter(p => p.n),
    }
  }).filter(m => m.n)
})
const topNo = ref(1)
// The handout of the module in view (slide and notes, two pages side by side) shows inside the
// overview in place of the cards; the structure panel then picks the module or part to read
const barElement = ref<HTMLElement | null>(null)
const { height: barHeight } = useElementSize(barElement, undefined, { box: 'border-box' })
const handoutRange = ref<{ start: number, end: number, name: string } | null>(null)
function toggleHandout() {
  const m = hereModule.value
  handoutRange.value = handoutRange.value || !m ? null : { start: m.start, end: m.end, name: m.name }
}
function pickSection(s: { start: number, end: number, first: number, name: string }) {
  if (handoutRange.value)
    handoutRange.value = { start: s.start, end: s.end, name: s.name }
  scrollToNo(s.first, handoutRange.value ? 'auto' : 'smooth')
}
const hereModule = computed(() => modules.value.find(m => topNo.value >= m.start && topNo.value <= m.end))
function handoutHref(start: number, end: number) {
  return `${pathPrefix}handout?range=${start}-${end}&spread`
}

// After a decision the next open suggestion comes into view
async function decideSuggestion(route: SlideRoute, accept: boolean) {
  await (accept ? suggestions.accept(route) : suggestions.reject(route))
  const open = shownSlides.value.filter(hasOpenSuggestion)
  const next = open.find(r => r.no > route.no) ?? open[0]
  if (!next)
    return
  const pos = shownSlides.value.indexOf(next)
  const top = paddingTop + Math.floor(pos / rowCount.value) * rowHeight.value
  const el = overviewElement.value
  // Only scroll when the card is not fully visible below the filter button
  if (el && (top < el.scrollTop + 60 || top + cardHeight.value > el.scrollTop + el.clientHeight - 20))
    el.scrollTo({ top: Math.max(0, top - 80), behavior: 'smooth' })
}
function suggestionTop(route: SlideRoute) {
  return paddingTop + Math.floor(shownSlides.value.indexOf(route) / rowCount.value) * rowHeight.value
}
// Jump to the next (or previous) row that holds an open suggestion, from where the view is now
function jumpSuggestion(direction: 1 | -1) {
  const el = overviewElement.value
  const open = shownSlides.value.filter(hasOpenSuggestion)
  if (!el || !open.length)
    return
  const here = el.scrollTop + 80
  const target = direction > 0
    ? open.find(r => suggestionTop(r) > here + 4) ?? open[0]
    : open.findLast(r => suggestionTop(r) < here - 4) ?? open[open.length - 1]
  el.scrollTo({ top: Math.max(0, suggestionTop(target) - 80), behavior: 'smooth' })
}

// Where a module or one of its parts starts: a small label above that card
const sectionStarts = computed(() => {
  const starts = new Map<number, { module: string, part?: string }>()
  const mods = modules.value
  let mi = 0
  let lastModule = -1
  let lastPart: string | undefined
  // The first shown slide of a module or part carries the label, also when a view hides its opener
  for (const route of shownSlides.value) {
    while (mi < mods.length && route.no > mods[mi].end)
      mi++
    const m = mods[mi]
    if (!m)
      break
    const part = m.submodules.find(p => route.no >= p.start && route.no <= p.end)?.name
    if (mi !== lastModule)
      starts.set(route.no, { module: m.name, part })
    else if (part && part !== lastPart)
      starts.set(route.no, { module: '', part })
    lastModule = mi
    lastPart = part
  }
  return starts
})

function close() {
  showOverview.value = false
}

function go(page: number) {
  goSlide(page)
  close()
}

// Reorder by drag and drop (dev server only): drop a card on the left or right half of another
// one to move it before or after; the server moves the slide's source block between files.
const canReorder = __DEV__
const REOPEN_KEY = 'slidev-overview-after-move'
const drag = ref<{ from: number, over: number | null, place: 'before' | 'after' } | null>(null)
const moveMessage = ref('')
let moveMessageTimer: ReturnType<typeof setTimeout> | undefined
function showMoveMessage(text: string) {
  moveMessage.value = text
  clearTimeout(moveMessageTimer)
  moveMessageTimer = setTimeout(() => moveMessage.value = '', 4000)
}
function onDragStart(e: DragEvent, no: number) {
  if (!canReorder)
    return
  drag.value = { from: no, over: null, place: 'before' }
  e.dataTransfer?.setData('text/plain', String(no))
  if (e.dataTransfer)
    e.dataTransfer.effectAllowed = 'move'
}
function onDragOver(e: DragEvent, no: number) {
  if (!drag.value)
    return
  e.preventDefault()
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
  drag.value.over = no
  drag.value.place = e.clientX - rect.left < rect.width / 2 ? 'before' : 'after'
  if (e.dataTransfer)
    e.dataTransfer.dropEffect = 'move'
}
async function onDrop(no: number) {
  const d = drag.value
  drag.value = null
  if (!d || d.from === no)
    return
  try {
    const response = await fetch(`/__slidev/slides/${d.from}/move`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: no, place: d.place }),
    })
    const result = await response.json().catch(() => ({}))
    if (!response.ok)
      showMoveMessage(result.error || `Could not move slide ${d.from}`)
    else if (!result.unchanged) {
      // Every slide between the two spots changes its number: load the page again and
      // reopen the overview where it was
      try {
        sessionStorage.setItem(REOPEN_KEY, JSON.stringify({
          scroll: overviewElement.value?.scrollTop ?? 0,
          message: `Moved slide ${d.from} ${d.place} slide ${no}`,
        }))
      }
      catch {}
      location.reload()
    }
  }
  catch (error) {
    showMoveMessage(error instanceof Error ? error.message : String(error))
  }
}

function focus(page: number) {
  if (page === currentOverviewPage.value)
    return true
  return false
}

const xs = breakpoints.smaller('xs')
const sm = breakpoints.smaller('sm')

const padding = 4 * 16 * 2
const gap = 2 * 16
const cardWidth = computed(() => {
  if (xs.value)
    return windowSize.width.value - padding
  else if (sm.value)
    return (windowSize.width.value - padding - gap) / 2
  return 300
})

// The grid is windowed: only the rows around the viewport exist in the DOM,
// so opening and scrolling cost the same for forty slides and for a thousand.
// That needs fixed geometry, hence explicit columns and a fixed row height.
const paddingTop = 5 * 16
const rowGap = 16
const overscan = 1000 // keeps the 800px preload margin of the previews inside the window
const clientWidth = ref(0)
const scrollTop = ref(0)

const rowCount = computed(() => {
  const width = clientWidth.value || windowSize.width.value
  return Math.max(1, Math.floor((width - padding - outlineWidth.value + gap) / (cardWidth.value + gap)))
})
const cardHeight = computed(() => cardWidth.value / slideAspect.value + 2)
const rowHeight = computed(() => cardHeight.value + rowGap)
const totalRows = computed(() => Math.ceil(shownSlides.value.length / rowCount.value))
const totalHeight = computed(() => Math.max(0, totalRows.value * rowHeight.value - rowGap))

const rowRange = shallowRef({ start: 0, end: 0 })
function updateRowRange() {
  const top = scrollTop.value - paddingTop
  const start = Math.max(0, Math.floor((top - overscan) / rowHeight.value))
  const end = Math.max(start, Math.min(totalRows.value - 1, Math.floor((top + windowSize.height.value + overscan) / rowHeight.value)))
  if (start !== rowRange.value.start || end !== rowRange.value.end)
    rowRange.value = { start, end }
}
watch([scrollTop, rowHeight, totalRows, () => windowSize.height.value], updateRowRange, { immediate: true })

const windowSlides = computed(() => {
  const list = shownSlides.value
  const from = rowRange.value.start * rowCount.value
  const to = Math.min(list.length, (rowRange.value.end + 1) * rowCount.value)
  const items: { idx: number, route: SlideRoute }[] = []
  // `idx` stays the slide's index in the deck, also while the filter shortens the list
  for (let pos = from; pos < to; pos++)
    items.push({ idx: list[pos].no - 1, route: list[pos] })
  return items
})

watch([scrollTop, shownSlides, rowCount], () => topNo.value = firstVisibleNo(), { flush: 'post' })
// The structure panel follows the grid: the entry in view stays visible
const outlineElement = ref<HTMLElement | null>(null)
watch([topNo, showOutline], () => nextTick(() => {
  const here = outlineElement.value?.querySelectorAll<HTMLElement>('.is-here')
  here?.[here.length - 1]?.scrollIntoView({ block: 'nearest' })
}), { flush: 'post' })

function onScroll() {
  scrollTop.value = overviewElement.value?.scrollTop ?? 0
}

function measure() {
  const el = overviewElement.value
  if (el && el.clientWidth)
    clientWidth.value = el.clientWidth
}

function pageScrollTop(page: number) {
  const pos = filterNos.value ? Math.max(0, shownSlides.value.findIndex(route => route.no >= page)) : Math.max(0, page - 1)
  const row = Math.floor(pos / rowCount.value)
  const viewport = overviewElement.value?.clientHeight || windowSize.height.value
  const max = Math.max(0, totalHeight.value + paddingTop * 2 - viewport)
  return Math.min(max, Math.max(0, paddingTop + row * rowHeight.value + cardHeight.value / 2 - viewport / 2))
}

function scrollToOverviewPage(behavior: ScrollBehavior = 'smooth') {
  const top = pageScrollTop(currentOverviewPage.value)
  // Build the rows at the target before the first paint there.
  if (behavior !== 'smooth')
    scrollTop.value = top
  overviewElement.value?.scrollTo({ top, behavior })
}

const keyboardBuffer = ref<string>('')
const slidesOverviewHref = computed(() => {
  const query = new URLSearchParams(location.search)
  query.set('slide', String(currentSlideNo.value))
  return `${pathPrefix}overview?${query}`
})

async function captureSlidesOverview() {
  showOverview.value = false
  await snapshotManager.startCapturing(nav)
  showOverview.value = true
}

function openSlideStatusMenu(ev: MouseEvent, route: SlideRoute) {
  const items = computed(() => slideStatusControls.getContextMenuItems(route))
  if (!items.value.length)
    return
  openContextMenu(ev.pageX, ev.pageY, items)
  ev.preventDefault()
  ev.stopPropagation()
}

useEventListener('keypress', (e) => {
  if (!showOverview.value) {
    keyboardBuffer.value = ''
    return
  }
  if (e.key === 'Enter') {
    e.preventDefault()
    if (keyboardBuffer.value) {
      go(+keyboardBuffer.value)
      keyboardBuffer.value = ''
    }
    else {
      go(currentOverviewPage.value)
    }
    return
  }
  const num = Number.parseInt(e.key.replace(/\D/g, ''))
  if (Number.isNaN(num)) {
    keyboardBuffer.value = ''
    return
  }
  if (!keyboardBuffer.value && num === 0)
    return

  keyboardBuffer.value += String(num)

  // beyond the number of slides, reset
  if (+keyboardBuffer.value > slides.value.length) {
    keyboardBuffer.value = ''
    return
  }

  const extactMatch = slides.value.findIndex(i => `/${i.no}` === keyboardBuffer.value)
  if (extactMatch !== -1)
    currentOverviewPage.value = extactMatch + 1

  // When the input number is the largest at the number of digits, we go to that page directly.
  if (+keyboardBuffer.value * 10 > slides.value.length) {
    go(+keyboardBuffer.value)
    keyboardBuffer.value = ''
  }
})

watchEffect(() => {
  // Watch currentPage, make sure every time we open overview,
  // we focus on the right page.
  currentOverviewPage.value = currentSlideNo.value
  // Watch rowCount, make sure up and down shortcut work correctly.
  overviewRowCount.value = rowCount.value
})

watch(showOverview, async (show) => {
  if (!show)
    return
  // Window the rows around the current slide before the overlay mounts
  scrollTop.value = pageScrollTop(currentOverviewPage.value)
  hasOpened.value = true
  // Badges for recently added slides, where the deck's dev server knows the git history
  loadSlideAges()
  await nextTick()
  measure()
  scrollToOverviewPage('auto')
}, { immediate: true })

// After a drag-and-drop move the page reloads: open the overview again at the same scroll spot
if (canReorder) {
  let pending: { scroll?: number, message?: string } | null = null
  try {
    pending = JSON.parse(sessionStorage.getItem(REOPEN_KEY) || 'null')
    sessionStorage.removeItem(REOPEN_KEY)
  }
  catch {}
  if (pending) {
    const { scroll = 0, message } = pending
    showOverview.value = true
    setTimeout(() => {
      if (overviewElement.value) {
        overviewElement.value.scrollTop = scroll
        scrollTop.value = scroll
      }
      if (message)
        showMoveMessage(message)
    }, 50)
  }
}

watch([rowCount, rowHeight, () => windowSize.width.value], async () => {
  if (!showOverview.value)
    return
  await nextTick()
  measure()
  scrollToOverviewPage('auto')
})

watch(currentOverviewPage, async () => {
  if (!showOverview.value)
    return
  await nextTick()
  scrollToOverviewPage()
})
</script>

<template>
  <Transition
    enter-active-class="duration-150 ease-out"
    enter-from-class="opacity-0 scale-102"
    leave-active-class="duration-200 ease-in"
    leave-to-class="opacity-0 scale-102"
  >
    <div
      v-if="hasOpened"
      v-show="showOverview"
      ref="overviewElement"
      class="slidev-quick-overview fixed left-0 right-0 top-0 h-[calc(var(--vh,1vh)*100)] z-modal bg-main p-16 py-20 overflow-y-auto select-none"
      :style="outlineWidth ? { paddingLeft: `${64 + outlineWidth}px` } : undefined"
      @click="close"
      @scroll.passive="onScroll"
    >
      <div
        v-if="moveMessage"
        class="fixed top-4 left-1/2 -translate-x-1/2 z-20 px-3 py-1.5 rounded bg-main border border-main shadow text-sm"
        @click.stop
      >
        {{ moveMessage }}
      </div>
      <div class="relative w-full" :style="{ height: `${totalHeight}px` }">
        <div
          class="grid gap-y-4 gap-x-8 w-full absolute left-0"
          :style="{ top: `${rowRange.start * rowHeight}px`, gridTemplateColumns: `repeat(${rowCount}, minmax(0, 1fr))` }"
        >
          <div
            v-for="{ route, idx } of windowSlides"
            :key="route.no"
            :ref="el => register(idx, el as HTMLElement)"
            class="relative"
            :style="{ height: `${cardHeight}px` }"
          >
            <div
              v-if="sectionStarts.has(route.no)"
              class="slidev-quick-overview-section"
              :class="{ 'is-part': !sectionStarts.get(route.no)!.module }"
              :style="{ width: `${cardWidth}px` }"
            >
              {{ sectionStarts.get(route.no)!.module }}<template v-if="sectionStarts.get(route.no)!.module && sectionStarts.get(route.no)!.part">
                ·
              </template>{{ sectionStarts.get(route.no)!.part }}
            </div>
            <div
              v-if="drag && drag.over === route.no && drag.from !== route.no"
              class="absolute top-0 bottom-0 w-1 rounded bg-primary z-10 pointer-events-none"
              :style="{ left: drag.place === 'before' ? '-6px' : `${cardWidth + 4}px` }"
            />
            <div
              class="slidev-quick-overview-card block border rounded overflow-hidden bg-main hover:border-primary transition"
              :style="{ width: `${cardWidth + 2}px`, height: `${cardHeight}px` }"
              :class="focus(idx + 1) ? 'border-primary ring-2 ring-primary ring-op35 shadow-lg' : 'border-main'"
              :draggable="canReorder"
              @click="go(route.no)"
              @contextmenu="openSlideStatusMenu($event, route)"
              @dragstart="onDragStart($event, route.no)"
              @dragover="onDragOver($event, route.no)"
              @drop.prevent="onDrop(route.no)"
              @dragend="drag = null"
            >
              <div
                v-if="isSlideSkipped(route) || isSlidePrintHidden(route) || isSlideSolution(route) || getSlideStory(route) || isSlideNew(route) || isSlideEdited(route)"
                class="absolute right-1.5 top-1.5 z-1 flex gap-1 text-[9px] leading-none font-bold uppercase tracking-wide pointer-events-none shadow-sm"
              >
                <span
                  v-if="isSlideNew(route)"
                  class="rounded bg-pink-600 text-white px-1.5 py-0.5 dark:bg-pink-400 dark:text-black"
                  :title="`Added ${formatSlideAge(slideAges.get(route.no)?.added)}`"
                >
                  New
                </span>
                <span
                  v-else-if="isSlideEdited(route)"
                  class="rounded border border-pink-600 text-pink-700 bg-white/80 px-1.5 py-0.5 dark:border-pink-400 dark:text-pink-300 dark:bg-black/60"
                  :title="`Edited ${formatSlideAge(slideAges.get(route.no)?.changed)}`"
                >
                  Edited
                </span>
                <span
                  v-if="isSlideSkipped(route)"
                  class="rounded bg-amber-500 text-black px-1.5 py-0.5 dark:bg-amber-400 dark:text-black"
                >
                  Skip
                </span>
                <span
                  v-if="isSlidePrintHidden(route)"
                  class="rounded bg-sky-600 text-white px-1.5 py-0.5 dark:bg-sky-400 dark:text-black"
                >
                  No PDF
                </span>
                <span
                  v-if="isSlideSolution(route)"
                  class="rounded bg-emerald-600 text-white px-1.5 py-0.5 dark:bg-emerald-400 dark:text-black"
                >
                  Solution
                </span>
                <span
                  v-if="getSlideStory(route)"
                  class="rounded px-1.5 py-0.5"
                  :class="isParticipantStory(route) ? 'bg-violet-600 text-white dark:bg-violet-400 dark:text-black' : 'border border-violet-600 text-violet-700 bg-white/80 dark:border-violet-400 dark:text-violet-300 dark:bg-black/60'"
                  :title="isParticipantStory(route) ? 'A participant told this story: trainer editions only' : `story: ${getSlideStory(route)}`"
                >
                  {{ STORY_LABELS[getSlideStory(route)!] ?? getSlideStory(route) }}
                </span>
              </div>
              <SlideContainer
                v-if="rendered.has(idx)"
                :key="route.no"
                :no="route.no"
                :width="cardWidth"
                class="pointer-events-none"
              >
                <SlideWrapper
                  :clicks-context="getClicksContext(route)"
                  :route="route"
                  render-context="overview"
                />
                <DrawingPreview :page="route.no" />
              </SlideContainer>
            </div>
            <div
              v-if="hasOpenSuggestion(route)"
              class="slidev-quick-overview-suggest"
              :style="{ width: `${cardWidth + 2}px` }"
              :title="getSlideSuggestion(route)!.why"
              @click.stop
            >
              <span class="slidev-quick-overview-suggest-text">
                <b>Suggestion:</b>
                {{ describeSuggestion(getSlideSuggestion(route)!) }}<template v-if="getSlideSuggestion(route)!.why">
                  · {{ getSlideSuggestion(route)!.why }}
                </template>
              </span>
              <template v-if="slideStatusControls.canUpdate.value">
                <button type="button" title="Accept the suggestion" :disabled="suggestions.busy.value.has(route.no)" @click.stop="decideSuggestion(route, true)">
                  Accept
                </button>
                <button type="button" title="Reject: remove the suggestion, change nothing" :disabled="suggestions.busy.value.has(route.no)" @click.stop="decideSuggestion(route, false)">
                  Reject
                </button>
              </template>
            </div>
            <div
              class="absolute top-0"
              :style="`left: ${cardWidth + 5}px`"
            >
              <template v-if="keyboardBuffer && String(idx + 1).startsWith(keyboardBuffer)">
                <span class="text-green font-bold">{{ keyboardBuffer }}</span>
                <span class="opacity-50">{{ String(idx + 1).slice(keyboardBuffer.length) }}</span>
              </template>
              <span v-else class="opacity-50">
                {{ idx + 1 }}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  </Transition>
  <div
    v-if="hasOpened"
    v-show="showOverview"
    ref="barElement"
    class="slidev-quick-overview-bar fixed top-0 right-0 z-modal bg-main"
    :style="{ left: `${outlineWidth ? outlineWidth + 32 : 0}px`, paddingLeft: `${outlineWidth ? 32 : 64}px` }"
    @click.stop
  >
    <button type="button" :class="{ 'is-on': showOutline }" title="Show the modules and parts of the deck" @click="showOutline = !showOutline">
      <span class="i-carbon:tree-view-alt" /> Structure
    </button>
    <span class="slidev-quick-overview-bar-sep" />
    <div class="slidev-quick-overview-seg" role="group" aria-label="Views">
      <button
        v-for="v of mainViews" :key="v.key" type="button"
        :class="{ 'is-on': view === v.key }" :title="v.title" @click="setView(v.key)"
      >
        {{ v.label }} <span class="opacity-60">{{ viewCounts[v.key] }}</span>
      </button>
    </div>
    <select
      class="slidev-quick-overview-pick" :class="{ 'is-on': viewGroup === 'status' }"
      title="Filter by status: skipped, optional, solutions, recently changed, open suggestions"
      :value="viewGroup === 'status' ? view : ''" @change="pickView"
    >
      <option value="">
        Status
      </option>
      <template v-for="v of statusViews" :key="v.key">
        <option v-if="viewCounts[v.key] || view === v.key" :value="v.key" :title="v.title">
          {{ v.label }} · {{ viewCounts[v.key] }}
        </option>
      </template>
    </select>
    <select
      class="slidev-quick-overview-pick" :class="{ 'is-on': viewGroup === 'kind' }"
      title="Filter by kind of slide: stories (mine, participants', public), class questions, quiz, labs"
      :value="viewGroup === 'kind' ? view : ''" @change="pickView"
    >
      <option value="">
        Kind
      </option>
      <template v-for="v of kindViews" :key="v.key">
        <option v-if="viewCounts[v.key] || view === v.key" :value="v.key" :title="v.title">
          {{ v.label }} · {{ viewCounts[v.key] }}
        </option>
      </template>
    </select>
    <button
      v-if="openSuggestions.length && view !== 'suggest'" type="button" class="is-suggest"
      title="Slides with an open review suggestion" @click="setView('suggest')"
    >
      Suggestions <span class="opacity-60">{{ openSuggestions.length }}</span>
    </button>
    <template v-if="hereModule">
      <span class="slidev-quick-overview-bar-sep" />
      <button
        type="button" :class="{ 'is-on': handoutRange }"
        title="Read the handout pages (slide and notes) here, two side by side; pick a module or part in the structure panel"
        @click="toggleHandout"
      >
        <span class="i-carbon:document" /> Handout<template v-if="handoutRange">: <span class="truncate max-w-40">{{ handoutRange.name }}</span></template>
      </button>
      <a
        v-if="handoutRange" class="slidev-quick-overview-bar-link" target="_blank"
        :href="handoutHref(handoutRange.start, handoutRange.end)" title="Open these handout pages in their own tab"
      >
        <span class="i-carbon:launch" />
      </a>
    </template>
    <template v-if="openSuggestions.length">
      <button type="button" class="is-suggest" title="Scroll to the previous open suggestion" @click="jumpSuggestion(-1)">
        ↑
      </button>
      <button type="button" class="is-suggest" title="Scroll to the next open suggestion" @click="jumpSuggestion(1)">
        Next ↓
      </button>
    </template>
  </div>
  <iframe
    v-if="hasOpened && handoutRange"
    v-show="showOverview"
    :key="`${handoutRange.start}-${handoutRange.end}`"
    class="slidev-quick-overview-handout fixed right-0 bottom-0 z-modal bg-main"
    :style="{ left: `${outlineWidth ? outlineWidth + 32 : 0}px`, top: `${barHeight || 60}px`, width: `calc(100% - ${outlineWidth ? outlineWidth + 32 : 0}px)`, height: `calc(100% - ${barHeight || 60}px)` }"
    :src="handoutHref(handoutRange.start, handoutRange.end)"
  />
  <div
    v-if="outlineWidth"
    v-show="showOverview"
    ref="outlineElement"
    class="slidev-quick-overview-outline fixed left-0 top-0 bottom-0 z-modal bg-main border-r border-main overflow-y-auto"
    :style="{ width: `${outlineWidth + 32}px` }"
    @click.stop
  >
    <div class="slidev-quick-overview-outline-head">
      {{ shownSlides.length }} of {{ slides.length }} slides
    </div>
    <template v-for="m of outline" :key="m.start">
      <button type="button" class="is-module" :class="{ 'is-here': topNo >= m.start && topNo <= m.end }" @click="pickSection(m)">
        <span class="truncate">{{ m.name }}</span><a class="slidev-quick-overview-outline-handout" target="_blank" :href="handoutHref(m.start, m.end)" title="Handout pages of this module" @click.stop><span class="i-carbon:document" /></a>
        <span class="opacity-60">{{ m.n }}<template v-if="m.n !== m.total">/{{ m.total }}</template></span>
      </button>
      <button
        v-for="p of m.parts" :key="p.start" type="button" class="is-part"
        :class="{ 'is-here': topNo >= p.start && topNo <= p.end }" @click="pickSection(p)"
      >
        <span class="truncate">{{ p.name }}</span><span class="opacity-60">{{ p.n }}</span>
      </button>
    </template>
  </div>
  <div
    v-show="showOverview"
    class="fixed top-4 right-4 z-modal text-gray-400 flex flex-col items-center gap-2"
  >
    <IconButton title="Close" class="text-2xl" @click="close">
      <div class="i-carbon:close" />
    </IconButton>
    <IconButton
      v-if="__SLIDEV_FEATURE_PRESENTER__"
      as="a"
      title="Slides Overview"
      target="_blank"
      :href="slidesOverviewHref"
      tab-index="-1"
      class="text-2xl"
    >
      <div class="i-carbon:list-boxes" />
    </IconButton>
    <IconButton
      v-if="__DEV__ && isScreenshotSupported"
      title="Capture slides as images"
      class="text-2xl"
      @click="captureSlidesOverview"
    >
      <div class="i-carbon:drop-photo" />
    </IconButton>
  </div>
</template>

<style>
/* Module and part names sit in the gap above the first card of a section */
.slidev-quick-overview-section {
  position: absolute;
  left: 0;
  top: -15px;
  height: 14px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 10px;
  line-height: 14px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--slidev-theme-primary, currentColor);
  pointer-events: none;
}
.slidev-quick-overview-section.is-part {
  font-weight: 600;
  color: inherit;
  opacity: 0.6;
}

/* A review suggestion lies over the lower edge of its card */
.slidev-quick-overview-suggest {
  position: absolute;
  left: 0;
  bottom: 0;
  z-index: 2;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 6px;
  font-size: 10.5px;
  line-height: 1.3;
  color: #111;
  background: #fde68a;
  border: 1px solid #b45309;
  border-radius: 0 0 4px 4px;
  cursor: default;
}
.slidev-quick-overview-suggest-text {
  flex: 1;
  min-width: 0;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.slidev-quick-overview-suggest button {
  flex: none;
  padding: 2px 7px;
  font-size: 10.5px;
  font-weight: 700;
  color: #111;
  background: #fff;
  border: 1px solid #111;
  border-radius: 3px;
  cursor: pointer;
}
.slidev-quick-overview-suggest button:hover { background: #111; color: #fff; }
.slidev-quick-overview-suggest button:disabled { opacity: 0.5; cursor: wait; }

/* View and structure buttons above the grid */
.slidev-quick-overview-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  /* A solid strip: the cards scroll under it, not through it */
  /* Room on the right for the class-mode chip and the close button */
  padding: 12px 180px 10px 64px;
  border-bottom: 1px solid rgba(127, 127, 127, 0.3);
}
.slidev-quick-overview-bar button,
.slidev-quick-overview-bar-link {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.3;
  color: inherit;
  background: var(--slidev-code-background, rgba(127, 127, 127, 0.12));
  border: 1px solid rgba(127, 127, 127, 0.45);
  border-radius: 4px;
  cursor: pointer;
}
.slidev-quick-overview-bar button:hover,
.slidev-quick-overview-bar-link:hover { border-color: currentColor; }
.slidev-quick-overview-bar button.is-on {
  color: #fff;
  background: var(--slidev-theme-primary, #2563eb);
  border-color: var(--slidev-theme-primary, #2563eb);
}
.slidev-quick-overview-bar button.is-suggest { color: #111; background: #fde68a; border-color: #b45309; }
.slidev-quick-overview-bar button.is-suggest.is-on { color: #fde68a; background: #111; border-color: #fde68a; }
.slidev-quick-overview-bar-sep { width: 1px; height: 18px; background: rgba(127, 127, 127, 0.45); }
.slidev-quick-overview-seg { display: inline-flex; }
.slidev-quick-overview-bar .slidev-quick-overview-seg button { border-radius: 0; margin-left: -1px; }
.slidev-quick-overview-bar .slidev-quick-overview-seg button:first-child { border-radius: 4px 0 0 4px; margin-left: 0; }
.slidev-quick-overview-bar .slidev-quick-overview-seg button:last-child { border-radius: 0 4px 4px 0; }
.slidev-quick-overview-pick {
  padding: 4px 8px;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.3;
  color: inherit;
  background: var(--slidev-code-background, rgba(127, 127, 127, 0.12));
  border: 1px solid rgba(127, 127, 127, 0.45);
  border-radius: 4px;
  cursor: pointer;
}
.slidev-quick-overview-pick:hover { border-color: currentColor; }
.slidev-quick-overview-pick.is-on {
  color: #fff;
  background: var(--slidev-theme-primary, #2563eb);
  border-color: var(--slidev-theme-primary, #2563eb);
}
.slidev-quick-overview-pick option { color: #111; background: #fff; }

.slidev-quick-overview-outline { padding: 14px 8px 24px; font-size: 12px; }
.slidev-quick-overview-outline-handout { display: inline-flex; visibility: hidden; opacity: 0.7; }
.slidev-quick-overview-outline button:hover .slidev-quick-overview-outline-handout { visibility: visible; }
.slidev-quick-overview-outline-handout:hover { opacity: 1; color: var(--slidev-theme-primary, #2563eb); }

/* Thin scrollbars for the grid and the structure panel */
.slidev-quick-overview,
.slidev-quick-overview-outline {
  scrollbar-width: thin;
  scrollbar-color: rgba(127, 127, 127, 0.55) transparent;
}
.slidev-quick-overview::-webkit-scrollbar,
.slidev-quick-overview-outline::-webkit-scrollbar { width: 8px; }
.slidev-quick-overview::-webkit-scrollbar-thumb,
.slidev-quick-overview-outline::-webkit-scrollbar-thumb { background: rgba(127, 127, 127, 0.55); border-radius: 4px; }
.slidev-quick-overview::-webkit-scrollbar-track,
.slidev-quick-overview-outline::-webkit-scrollbar-track { background: transparent; }
.slidev-quick-overview-outline-head {
  padding: 4px 8px 10px;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  opacity: 0.6;
}
.slidev-quick-overview-outline button {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 3px 8px;
  text-align: left;
  border: 1px solid transparent;
  border-radius: 4px;
  cursor: pointer;
  font-variant-numeric: tabular-nums;
}
.slidev-quick-overview-outline button > .truncate { flex: 1; min-width: 0; }
.slidev-quick-overview-handout { border: 0; }
.slidev-quick-overview-outline button.is-module { margin-top: 6px; font-weight: 700; }
.slidev-quick-overview-outline button.is-part { padding-left: 20px; opacity: 0.85; }
.slidev-quick-overview-outline button:hover { border-color: rgba(127, 127, 127, 0.5); }
.slidev-quick-overview-outline button.is-here { color: var(--slidev-theme-primary, #2563eb); border-color: currentColor; opacity: 1; }

/* Each card is a fixed-size box: its slide never affects layout or paint outside. */
.slidev-quick-overview-card {
  contain: strict;
}

/* Thumbnails show the final state. Looping or entrance animations in dozens of
   live slides only cost frames here; zero durations keep the end states. */
.slidev-quick-overview-card .slidev-slide-content *,
.slidev-quick-overview-card .slidev-slide-content *::before,
.slidev-quick-overview-card .slidev-slide-content *::after {
  animation-duration: 0s !important;
  animation-delay: 0s !important;
  animation-iteration-count: 1 !important;
  transition-duration: 0s !important;
  transition-delay: 0s !important;
}
</style>
