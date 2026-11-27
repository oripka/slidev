<script setup lang="ts">
import type { ClicksContext, SlideRoute } from '@slidev/types'
import type { SlideSubmodule } from '../logic/modules'
import TitleRenderer from '#slidev/title-renderer'
import { useEventListener, useLocalStorage } from '@vueuse/core'
import { computed, nextTick, ref, watch } from 'vue'
import { createFixedClicks } from '../composables/useClicks'
import { useLiveSlidePreviews } from '../composables/useLiveSlidePreviews'
import { useNav } from '../composables/useNav'
import { CLICKS_MAX } from '../constants'
import { slideAspect } from '../env'
import { fallbackName, getSlideModules, isChapterSlide, renderableTitle } from '../logic/modules'
import { isSlideEdited, isSlideNew, loadSlideAges, slideRecentDays } from '../logic/slide-ages'
import { showModuleOverview } from '../state'
import SlideContainer from './SlideContainer.vue'
import SlideWrapper from './SlideWrapper.vue'

const RE_MODULE_DIGIT = /^[1-9]$/

const { slides, currentSlideNo, go: goSlide } = useNav()

const modules = computed(() => getSlideModules(slides.value))
// Recently added slides, where the deck's dev server knows the git history
const newCounts = computed(() => modules.value.map(m => m.slides.filter(s => isSlideNew(s)).length))
const newTotal = computed(() => newCounts.value.reduce((sum, count) => sum + count, 0))

const currentModuleIndex = computed(() =>
  modules.value.findIndex(m => currentSlideNo.value >= m.start && currentSlideNo.value <= m.end),
)

// Keyboard focus: the module list (left) or the slides of the selected module (right)
const pane = ref<'modules' | 'slides'>('modules')
const selectedModule = ref(0)
const selectedSlide = ref(0)
const moduleRefs = ref<HTMLElement[]>([])
const slideRefs = ref<HTMLElement[]>([])

const activeModule = computed(() => modules.value[selectedModule.value])

// Parts of the selected module: a heading before the first slide of each part
const partStarts = computed(() => new Map((activeModule.value?.submodules ?? []).map(p => [p.start, p])))
const currentPart = computed(() => activeModule.value?.submodules.find(p => currentSlideNo.value >= p.start && currentSlideNo.value <= p.end))
const selectedPart = computed(() => {
  const no = activeModule.value?.slides[selectedSlide.value]?.no ?? 0
  return activeModule.value?.submodules.find(p => no >= p.start && no <= p.end)
})
function partRange(p: SlideSubmodule) {
  return p.start === p.end ? `${p.start}` : `${p.start}–${p.end}`
}
function selectPart(part: SlideSubmodule | undefined) {
  const m = activeModule.value
  if (!m || !part)
    return
  selectedSlide.value = Math.max(0, m.slides.findIndex(s => s.no === part.start))
  pane.value = 'slides'
  nextTick(() => {
    const el = slideRefs.value[selectedSlide.value]
    const head = el?.previousElementSibling
    ;(head?.classList.contains('sub-head') ? head : el)?.scrollIntoView({ block: 'start' })
  })
}
// [ and ]: the part before and after the selected slide
function stepPart(delta: number) {
  const parts = activeModule.value?.submodules ?? []
  if (!parts.length)
    return
  const at = selectedPart.value?.index ?? -1
  const first = activeModule.value?.slides[selectedSlide.value]?.no === selectedPart.value?.start
  const target = delta < 0 && at >= 0 && !first ? at : at + delta
  selectPart(parts[Math.max(0, Math.min(parts.length - 1, target))])
}

// Right pane: slide titles as a list, or the slides themselves as thumbnails (key: v)
const view = useLocalStorage<'list' | 'grid'>('slidev-module-overview-view', 'list')
const THUMB_WIDTH = 212
const THUMB_GAP = 14
const thumbHeight = computed(() => THUMB_WIDTH / slideAspect.value)
const slidesPane = ref<HTMLElement | null>(null)
const activeSlides = computed<SlideRoute[]>(() => activeModule.value?.slides ?? [])
const previewsOn = computed(() => showModuleOverview.value && view.value === 'grid')
const { register, rendered } = useLiveSlidePreviews(activeSlides, slidesPane, previewsOn)
const clicksContexts = new WeakMap<SlideRoute, ClicksContext>()
function getClicksContext(route: SlideRoute) {
  if (!clicksContexts.has(route))
    clicksContexts.set(route, createFixedClicks(route, CLICKS_MAX))
  return clicksContexts.get(route)!
}
function setItem(index: number, el: unknown) {
  if (el instanceof HTMLElement)
    slideRefs.value[index] = el
}
function setCard(index: number, el: unknown) {
  const node = el instanceof HTMLElement ? el : null
  if (node)
    slideRefs.value[index] = node
  register(index, node)
}
// Thumbnails per row, for arrow-key movement in the grid
function gridColumns() {
  const width = (slidesPane.value?.clientWidth ?? 0) - 24
  return Math.max(1, Math.floor((width + THUMB_GAP) / (THUMB_WIDTH + THUMB_GAP)))
}
// Up and down in the grid: the nearest thumbnail in the row above or below (rows break at part headings)
function gridRowStep(delta: number) {
  const cur = slideRefs.value[selectedSlide.value]?.getBoundingClientRect()
  if (!cur)
    return selectedSlide.value
  let best = selectedSlide.value
  let bestTop: number | undefined
  let bestDx = Infinity
  for (let i = selectedSlide.value + delta; i >= 0 && i < activeSlides.value.length; i += delta) {
    const r = slideRefs.value[i]?.getBoundingClientRect()
    if (!r || Math.abs(r.top - cur.top) < 2)
      continue
    if (bestTop != null && Math.abs(r.top - bestTop) > 2)
      break
    bestTop = r.top
    const dx = Math.abs(r.left - cur.left)
    if (dx < bestDx) {
      bestDx = dx
      best = i
    }
  }
  return best
}
function sameRowAsPrevious() {
  const cur = slideRefs.value[selectedSlide.value]?.getBoundingClientRect()
  const prev = slideRefs.value[selectedSlide.value - 1]?.getBoundingClientRect()
  return !!cur && !!prev && Math.abs(cur.top - prev.top) < 2
}
function toggleView() {
  view.value = view.value === 'list' ? 'grid' : 'list'
  scrollSelected()
}

function progress(index: number) {
  const m = modules.value[index]
  if (!m || index !== currentModuleIndex.value)
    return 0
  return (currentSlideNo.value - m.start + 1) / m.slides.length
}

function close() {
  showModuleOverview.value = false
}

function go(no: number) {
  goSlide(no)
  close()
}

function selectModule(index: number, focusSlides = false) {
  selectedModule.value = Math.max(0, Math.min(modules.value.length - 1, index))
  const m = activeModule.value
  const inModule = m ? m.slides.findIndex(s => s.no === currentSlideNo.value) : -1
  selectedSlide.value = Math.max(0, inModule)
  if (focusSlides)
    pane.value = 'slides'
}

function scrollSelected() {
  nextTick(() => {
    moduleRefs.value[selectedModule.value]?.scrollIntoView({ block: 'nearest' })
    if (pane.value === 'slides')
      slideRefs.value[selectedSlide.value]?.scrollIntoView({ block: 'nearest' })
  })
}

watch(showModuleOverview, (show) => {
  if (!show)
    return
  loadSlideAges()
  pane.value = 'modules'
  selectModule(Math.max(0, currentModuleIndex.value))
  nextTick(() => {
    moduleRefs.value[selectedModule.value]?.scrollIntoView({ block: 'center' })
    slideRefs.value[selectedSlide.value]?.scrollIntoView({ block: 'center' })
  })
}, { immediate: true })

useEventListener('keydown', (e: KeyboardEvent) => {
  if (!showModuleOverview.value)
    return
  const m = activeModule.value
  const last = (m?.slides.length ?? 1) - 1
  // In the thumbnail grid the arrows move in two dimensions
  const inGrid = pane.value === 'slides' && view.value === 'grid'
  const step = inGrid ? gridColumns() : 1
  let handled = true
  let keepScroll = false
  switch (e.key) {
    case 'ArrowDown':
      if (pane.value === 'modules')
        selectModule(selectedModule.value + 1)
      else if (m)
        selectedSlide.value = inGrid ? gridRowStep(1) : Math.min(last, selectedSlide.value + step)
      break
    case 'ArrowUp':
      if (pane.value === 'modules')
        selectModule(selectedModule.value - 1)
      else
        selectedSlide.value = inGrid ? gridRowStep(-1) : Math.max(0, selectedSlide.value - step)
      break
    case 'ArrowRight':
      if (inGrid)
        selectedSlide.value = Math.min(last, selectedSlide.value + 1)
      else
        pane.value = 'slides'
      break
    case 'Tab':
      pane.value = pane.value === 'modules' ? 'slides' : 'modules'
      break
    case 'ArrowLeft':
      // The first thumbnail of a row leads back to the module list
      if (inGrid && sameRowAsPrevious())
        selectedSlide.value -= 1
      else
        pane.value = 'modules'
      break
    case 'v':
    case 'V':
      if (e.metaKey || e.ctrlKey || e.altKey)
        handled = false
      else
        toggleView()
      break
    case '[':
      stepPart(-1)
      keepScroll = true
      break
    case ']':
      stepPart(1)
      keepScroll = true
      break
    case 'Home':
      pane.value === 'modules' ? selectModule(0) : (selectedSlide.value = 0)
      break
    case 'End':
      pane.value === 'modules' ? selectModule(modules.value.length - 1) : (selectedSlide.value = (m?.slides.length ?? 1) - 1)
      break
    case 'Enter':
      if (m)
        go(pane.value === 'modules' ? m.start : m.slides[selectedSlide.value].no)
      break
    case 'Escape':
      close()
      break
    default:
      // 1–9 jump to that module
      if (RE_MODULE_DIGIT.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey)
        selectModule(+e.key - 1)
      else
        handled = false
  }
  if (handled) {
    e.preventDefault()
    e.stopPropagation()
    if (!keepScroll)
      scrollSelected()
  }
}, { capture: true })
</script>

<template>
  <Transition
    enter-from-class="op0 scale-98"
    enter-active-class="transition duration-150 ease-out"
    leave-to-class="op0 scale-98"
    leave-active-class="transition duration-100 ease-in"
  >
    <div
      v-if="showModuleOverview"
      id="slidev-module-overview"
      class="fixed inset-0 z-modal flex items-center justify-center bg-black/45 backdrop-blur-3"
      @click.self="close"
    >
      <div class="mo-panel bg-main text-main">
        <header class="mo-head">
          <div class="i-carbon:tree-view-alt mo-head-icon" />
          <div class="mo-head-title">
            Modules
          </div>
          <div class="mo-head-meta">
            {{ modules.length }} modules · {{ slides.length }} slides
            <span v-if="newTotal" class="mo-new" :title="`Added in the last ${slideRecentDays} days`">{{ newTotal }} new</span>
          </div>
          <div class="flex-auto" />
          <div class="mo-view" role="group" aria-label="Slide view">
            <button :class="{ on: view === 'list' }" title="Slide titles (v)" @click="view = 'list'">
              <div class="i-carbon:list" /> Titles
            </button>
            <button :class="{ on: view === 'grid' }" title="Slide thumbnails (v)" @click="view = 'grid'">
              <div class="i-carbon:grid" /> Slides
            </button>
          </div>
          <button class="slidev-icon-btn" title="Close (Esc)" @click="close">
            <div class="i-carbon:close" />
          </button>
        </header>

        <div class="mo-body">
          <!-- Modules -->
          <ol class="mo-scroll mo-modules">
            <li
              v-for="(m, i) in modules"
              :key="`${m.start}-${m.name}`"
              ref="moduleRefs"
              class="mod-item"
              :class="{
                'is-selected': i === selectedModule,
                'is-focused': i === selectedModule && pane === 'modules',
                'is-current': i === currentModuleIndex,
              }"
              @click="selectModule(i, true)"
              @dblclick="go(m.start)"
            >
              <span class="mod-num">{{ String(i + 1).padStart(2, '0') }}</span>
              <span class="mod-body">
                <TitleRenderer v-if="m.titleNo" class="mod-name" :no="m.titleNo" />
                <span v-else class="mod-name">{{ m.name }}</span>
                <span class="mod-meta">
                  {{ m.start === m.end ? `${m.start}` : `${m.start}–${m.end}` }}
                  · {{ m.slides.length }} {{ m.slides.length === 1 ? 'slide' : 'slides' }}
                  <template v-if="m.submodules.length">
                    · {{ m.submodules.length }} {{ m.submodules.length === 1 ? 'part' : 'parts' }}
                  </template>
                  <span v-if="newCounts[i]" class="mo-new" :title="`Added in the last ${slideRecentDays} days`">{{ newCounts[i] }} new</span>
                </span>
                <span v-if="i === currentModuleIndex" class="mod-progress"><i :style="{ width: `${progress(i) * 100}%` }" /></span>
                <span v-if="i === selectedModule && m.submodules.length" class="mod-parts">
                  <button
                    v-for="p in m.submodules"
                    :key="p.start"
                    class="mod-part"
                    :class="{ 'is-current': i === currentModuleIndex && p === currentPart, 'is-selected': pane === 'slides' && p === selectedPart }"
                    :title="`Slides ${partRange(p)}`"
                    @click.stop="selectPart(p)"
                    @dblclick.stop="go(p.start)"
                  >
                    <TitleRenderer v-if="p.titleNo" class="mod-part-name" :no="p.titleNo" />
                    <span v-else class="mod-part-name">{{ p.name }}</span>
                    <span class="mod-part-meta">{{ p.slides.length }}</span>
                  </button>
                </span>
              </span>
              <button class="mod-go" title="Go to module start" @click.stop="go(m.start)">
                <div class="i-carbon:arrow-right" />
              </button>
            </li>
          </ol>

          <!-- Slides of the selected module -->
          <div v-if="activeModule" ref="slidesPane" class="mo-scroll mo-slides">
            <div class="mo-slides-head">
              <span class="mo-slides-num">{{ String(selectedModule + 1).padStart(2, '0') }}</span>
              <TitleRenderer v-if="activeModule.titleNo" class="mo-slides-title" :no="activeModule.titleNo" />
              <span v-else class="mo-slides-title">{{ activeModule.name }}</span>
              <span class="mo-slides-meta">{{ activeModule.slides.length }} {{ activeModule.slides.length === 1 ? 'slide' : 'slides' }}</span>
              <button class="mo-slides-go" @click="go(activeModule.start)">
                Start <div class="i-carbon:arrow-right" />
              </button>
            </div>
            <ul v-if="view === 'list'" class="m-0 p-0 list-none">
              <template v-for="(s, j) in activeModule.slides" :key="s.no">
                <li v-if="partStarts.has(s.no)" class="sub-head" @click="go(s.no)">
                  <TitleRenderer v-if="partStarts.get(s.no)!.titleNo" class="sub-head-name" :no="s.no" />
                  <span v-else class="sub-head-name">{{ partStarts.get(s.no)!.name }}</span>
                  <span class="sub-head-meta">{{ partRange(partStarts.get(s.no)!) }} · {{ partStarts.get(s.no)!.slides.length }} {{ partStarts.get(s.no)!.slides.length === 1 ? 'slide' : 'slides' }}</span>
                </li>
                <li
                  :ref="el => setItem(j, el)"
                  class="slide-item"
                  :class="{
                    'is-chapter': isChapterSlide(s) && !activeModule.submodules.length,
                    'in-part': activeModule.submodules.length,
                    'is-current': s.no === currentSlideNo,
                    'is-focused': pane === 'slides' && j === selectedSlide,
                  }"
                  @click="go(s.no)"
                >
                  <span class="slide-no">{{ s.no }}</span>
                  <TitleRenderer v-if="renderableTitle(s)" class="slide-title" :no="s.no" />
                  <span v-else class="slide-title">{{ fallbackName(s) }}</span>
                  <span v-if="isSlideNew(s)" class="mo-new">new</span>
                  <span v-else-if="isSlideEdited(s)" class="mo-edited">edited</span>
                  <span v-if="s.no === currentSlideNo" class="slide-here">current</span>
                </li>
              </template>
            </ul>
            <div v-else class="mo-grid" :style="{ gridTemplateColumns: `repeat(auto-fill, ${THUMB_WIDTH}px)`, gap: `${THUMB_GAP}px` }">
              <template v-for="(s, j) in activeModule.slides" :key="s.no">
                <div v-if="partStarts.has(s.no)" class="sub-head sub-head-grid" @click="go(s.no)">
                  <TitleRenderer v-if="partStarts.get(s.no)!.titleNo" class="sub-head-name" :no="s.no" />
                  <span v-else class="sub-head-name">{{ partStarts.get(s.no)!.name }}</span>
                  <span class="sub-head-meta">{{ partRange(partStarts.get(s.no)!) }} · {{ partStarts.get(s.no)!.slides.length }} {{ partStarts.get(s.no)!.slides.length === 1 ? 'slide' : 'slides' }}</span>
                </div>
                <div
                  :ref="el => setCard(j, el)"
                  class="slide-card"
                  :class="{
                    'is-chapter': isChapterSlide(s),
                    'is-current': s.no === currentSlideNo,
                    'is-focused': pane === 'slides' && j === selectedSlide,
                  }"
                  @click="go(s.no)"
                >
                  <div class="slide-thumb" :style="{ height: `${thumbHeight}px` }">
                    <SlideContainer
                      v-if="rendered.has(j)"
                      :key="s.no"
                      :no="s.no"
                      :width="THUMB_WIDTH"
                      class="pointer-events-none"
                    >
                      <SlideWrapper :clicks-context="getClicksContext(s)" :route="s" render-context="overview" />
                    </SlideContainer>
                  </div>
                  <div class="slide-cap">
                    <span class="slide-no">{{ s.no }}</span>
                    <TitleRenderer v-if="renderableTitle(s)" class="slide-title" :no="s.no" />
                    <span v-else class="slide-title">{{ fallbackName(s) }}</span>
                    <span v-if="isSlideNew(s)" class="mo-new">new</span>
                    <span v-else-if="isSlideEdited(s)" class="mo-edited">edited</span>
                  </div>
                </div>
              </template>
            </div>
          </div>
        </div>

        <footer class="mo-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> select</span>
          <span><kbd>←</kbd><kbd>→</kbd> modules / slides</span>
          <span><kbd>1</kbd>–<kbd>9</kbd> module</span>
          <span v-if="activeModule?.submodules.length"><kbd>[</kbd><kbd>]</kbd> part</span>
          <span><kbd>v</kbd> titles / slides</span>
          <span><kbd>Enter</kbd> go</span>
          <span><kbd>Esc</kbd> close</span>
        </footer>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.mo-new,
.mo-edited {
  flex: none;
  display: inline-block;
  margin-left: 6px;
  padding: 0 6px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  line-height: 16px;
  vertical-align: 1px;
  color: #db2777;
  border: 1px solid rgb(219 39 119 / 0.5);
  background: rgb(219 39 119 / 0.12);
}
.mo-edited {
  color: inherit;
  opacity: 0.6;
  border-color: rgb(128 128 128 / 0.45);
  background: transparent;
}
:global(html.dark) .mo-new {
  color: #f472b6;
  border-color: rgb(244 114 182 / 0.5);
  background: rgb(244 114 182 / 0.14);
}
.mo-panel {
  --mo-accent: var(--slidev-theme-primary, #3ab9d5);
  --mo-line: rgb(128 128 128 / 0.18);
  --mo-soft: rgb(128 128 128 / 0.07);
  --mo-bg: #fff;
  width: min(1320px, 94vw);
  height: min(880px, 90vh);
  display: grid;
  grid-template-rows: max-content minmax(0, 1fr) max-content;
  border-radius: var(--radius-14, 14px);
  border: 1px solid var(--mo-line);
  box-shadow: var(--design-shadow, 0 30px 80px -20px rgb(0 0 0 / 0.55));
  overflow: hidden;
}
.mo-head {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 1rem 1.5rem;
  border-bottom: 1px solid var(--mo-line);
}
.mo-head-icon {
  font-size: 1.3rem;
  color: var(--mo-accent);
}
.mo-head-title {
  font-size: 1.15rem;
  font-weight: 700;
}
.mo-head-meta {
  font-size: 0.9rem;
  opacity: 0.5;
}
.mo-body {
  display: grid;
  grid-template-columns: minmax(0, 5fr) minmax(0, 6fr);
  min-height: 0;
}

/* Thin scrollbars that only show while the pane is hovered */
.mo-scroll {
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: transparent transparent;
}
.mo-scroll:hover {
  scrollbar-color: rgb(128 128 128 / 0.35) transparent;
}
.mo-scroll::-webkit-scrollbar {
  width: 6px;
}
.mo-scroll::-webkit-scrollbar-track {
  background: transparent;
}
.mo-scroll::-webkit-scrollbar-thumb {
  border-radius: var(--radius-6, 6px);
  background: transparent;
}
.mo-scroll:hover::-webkit-scrollbar-thumb {
  background: rgb(128 128 128 / 0.35);
}

.mo-modules {
  margin: 0;
  padding: 0.75rem;
  list-style: none;
  border-right: 1px solid var(--mo-line);
}
.mod-item {
  position: relative;
  display: grid;
  grid-template-columns: 2.4rem minmax(0, 1fr);
  align-items: center;
  gap: 0.9rem;
  padding: 0.7rem 2.6rem 0.7rem 0.9rem;
  margin-bottom: 2px;
  border-radius: var(--radius-10, 10px);
  cursor: pointer;
}
.mod-item:hover {
  background: var(--mo-soft);
}
.mod-item.is-selected {
  background: color-mix(in srgb, var(--mo-accent) 13%, transparent);
}
.mod-item.is-focused::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0.6rem;
  bottom: 0.6rem;
  width: 3px;
  border-radius: var(--radius-3, 3px);
  background: var(--mo-accent);
}
.mod-num {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.95rem;
  font-weight: 700;
  text-align: center;
  opacity: 0.45;
}
.mod-item.is-current .mod-num,
.mod-item.is-selected .mod-num {
  opacity: 1;
  color: var(--mo-accent);
}
.mod-body {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  min-width: 0;
}
.mod-name {
  font-size: 1.05rem;
  font-weight: 600;
  line-height: 1.3;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.mod-name :deep(p) {
  margin: 0;
  display: inline;
}
.mod-meta {
  font-size: 0.82rem;
  opacity: 0.55;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.mod-progress {
  display: block;
  height: 3px;
  margin-top: 0.35rem;
  border-radius: var(--radius-3, 3px);
  background: var(--mo-line);
  overflow: hidden;
}
.mod-progress i {
  display: block;
  height: 100%;
  background: var(--mo-accent);
}
.mod-go {
  position: absolute;
  right: 0.5rem;
  top: 50%;
  transform: translateY(-50%);
  display: grid;
  place-items: center;
  width: 2rem;
  height: 2rem;
  border-radius: var(--radius-8, 8px);
  opacity: 0;
}
.mod-item:hover .mod-go,
.mod-item.is-selected .mod-go {
  opacity: 0.55;
}
.mod-go:hover {
  opacity: 1 !important;
  background: var(--mo-soft);
}

.mo-slides {
  padding: 0 0.75rem 0.75rem;
}
.mo-slides-head {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: baseline;
  gap: 0.75rem;
  padding: 1.1rem 0.75rem 0.9rem;
  margin-bottom: 0.25rem;
  border-bottom: 1px solid var(--mo-line);
  background: var(--mo-bg);
}
.mo-slides-num {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-weight: 700;
  color: var(--mo-accent);
}
.mo-slides-title {
  font-size: 1.2rem;
  font-weight: 700;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mo-slides-title :deep(p) {
  margin: 0;
  display: inline;
}
.mo-slides-meta {
  font-size: 0.85rem;
  opacity: 0.5;
  white-space: nowrap;
}
.mo-slides-go {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.3rem 0.8rem;
  border-radius: var(--radius-pill, 999px);
  font-size: 0.85rem;
  font-weight: 600;
  color: var(--mo-accent);
  background: color-mix(in srgb, var(--mo-accent) 12%, transparent);
}
.mo-slides-go:hover {
  background: color-mix(in srgb, var(--mo-accent) 22%, transparent);
}
.slide-item {
  display: flex;
  align-items: center;
  gap: 0.9rem;
  padding: 0.5rem 0.75rem;
  border-radius: var(--radius-8, 8px);
  cursor: pointer;
  font-size: 0.98rem;
}
.slide-item:hover {
  background: var(--mo-soft);
}
.slide-item.is-focused {
  background: color-mix(in srgb, var(--mo-accent) 13%, transparent);
}
.slide-item.is-chapter {
  margin-top: 0.6rem;
  font-weight: 700;
}
.slide-item:not(.is-chapter) .slide-title {
  padding-left: 1rem;
  opacity: 0.85;
}
.slide-item.is-current .slide-title {
  color: var(--mo-accent);
  opacity: 1;
}
.slide-no {
  flex: none;
  width: 2.6rem;
  text-align: right;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.82rem;
  opacity: 0.45;
}
.slide-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.slide-title :deep(p) {
  margin: 0;
  display: inline;
}
.slide-here {
  flex: none;
  font-size: 0.72rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  padding: 0.1rem 0.5rem;
  border-radius: var(--radius-pill, 999px);
  color: var(--mo-accent);
  background: color-mix(in srgb, var(--mo-accent) 14%, transparent);
}

.mo-foot {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem 1.4rem;
  padding: 0.7rem 1.5rem;
  border-top: 1px solid var(--mo-line);
  font-size: 0.82rem;
  opacity: 0.6;
}
kbd {
  display: inline-block;
  min-width: 1.4rem;
  padding: 0 0.3rem;
  margin-right: 0.2rem;
  text-align: center;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.78rem;
  border: 1px solid var(--mo-line);
  border-bottom-width: 2px;
  border-radius: var(--radius-4, 5px);
}
</style>

<style>
html.dark .mo-panel {
  --mo-bg: #121212;
}
</style>

<style scoped>
@media (max-width: 1100px) {
  .mo-body {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  }
  .mo-foot {
    display: none;
  }
}

/* Titles / Slides switch */
.mo-view {
  display: inline-flex;
  border: 1px solid var(--mo-line);
  border-radius: var(--radius-8, 8px);
  overflow: hidden;
  font-size: 0.85rem;
}
.mo-view button {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.3rem 0.7rem;
  opacity: 0.6;
}
.mo-view button + button {
  border-left: 1px solid var(--mo-line);
}
.mo-view button:hover {
  opacity: 1;
}
.mo-view button.on {
  opacity: 1;
  font-weight: 600;
  color: var(--mo-accent);
  background: color-mix(in srgb, var(--mo-accent) 12%, transparent);
}

/* Thumbnail grid */
.mo-grid {
  display: grid;
  justify-content: start;
  padding: 0.75rem 0.25rem 1rem;
}
.slide-card {
  cursor: pointer;
  min-width: 0;
}
.slide-thumb {
  position: relative;
  overflow: hidden;
  border: 1px solid var(--mo-line);
  border-radius: var(--radius-6, 6px);
  background: var(--mo-soft);
}
.slide-card:hover .slide-thumb {
  border-color: color-mix(in srgb, var(--mo-accent) 55%, transparent);
}
.slide-card.is-current .slide-thumb {
  border-color: var(--mo-accent);
}
.slide-card.is-focused .slide-thumb {
  border-color: var(--mo-accent);
  box-shadow: 0 0 0 2px var(--mo-accent);
}
.slide-cap {
  display: flex;
  align-items: baseline;
  gap: 0.45rem;
  padding: 0.35rem 0.1rem 0;
  font-size: 0.8rem;
  line-height: 1.25;
}
.slide-cap .slide-no {
  width: auto;
}
.slide-cap .slide-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  opacity: 0.85;
}
.slide-card.is-chapter .slide-title {
  font-weight: 700;
  opacity: 1;
}
.slide-card.is-current .slide-title {
  color: var(--mo-accent);
  opacity: 1;
}
.slide-cap .slide-title :deep(p) {
  margin: 0;
  display: inline;
}

/* Parts of a module */
.mod-parts {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 0.5rem;
}
.mod-part {
  display: inline-flex;
  align-items: baseline;
  gap: 0.4rem;
  max-width: 100%;
  padding: 0.16rem 0.5rem;
  border: 1px solid var(--mo-line);
  border-radius: var(--radius-6, 6px);
  background: transparent;
  font-size: 0.8rem;
  line-height: 1.3;
  cursor: pointer;
}
.mod-part:hover {
  background: var(--mo-soft);
}
.mod-part.is-selected {
  border-color: color-mix(in srgb, var(--mo-accent) 60%, transparent);
}
.mod-part.is-current {
  color: var(--mo-accent);
  border-color: var(--mo-accent);
  font-weight: 600;
}
.mod-part-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mod-part-name :deep(p) {
  margin: 0;
  display: inline;
}
.mod-part-meta {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.72rem;
  opacity: 0.5;
}
.sub-head {
  display: flex;
  align-items: baseline;
  gap: 0.75rem;
  margin: 1rem 0.75rem 0.25rem;
  padding-bottom: 0.3rem;
  border-bottom: 1px solid var(--mo-line);
  cursor: pointer;
  scroll-margin-top: 4.5rem;
}
.sub-head:first-child {
  margin-top: 0.5rem;
}
.sub-head-name {
  font-size: 0.74rem;
  font-weight: 700;
  letter-spacing: 0.09em;
  text-transform: uppercase;
  color: var(--mo-accent);
}
.sub-head-name :deep(p) {
  margin: 0;
  display: inline;
}
.sub-head-meta {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.72rem;
  opacity: 0.5;
}
.sub-head-grid {
  grid-column: 1 / -1;
  margin: 0.6rem 0 0;
}
.slide-item.in-part .slide-title {
  padding-left: 0;
}
.slide-item,
.slide-card {
  scroll-margin-top: 7rem;
}
</style>
