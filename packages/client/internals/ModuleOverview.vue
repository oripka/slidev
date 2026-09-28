<script setup lang="ts">
import TitleRenderer from '#slidev/title-renderer'
import { useEventListener } from '@vueuse/core'
import { computed, nextTick, ref, watch } from 'vue'
import { useNav } from '../composables/useNav'
import { fallbackName, getSlideModules, isChapterSlide, renderableTitle } from '../logic/modules'
import { showModuleOverview } from '../state'

const RE_MODULE_DIGIT = /^[1-9]$/

const { slides, currentSlideNo, go: goSlide } = useNav()

const modules = computed(() => getSlideModules(slides.value))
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
  pane.value = 'modules'
  selectModule(Math.max(0, currentModuleIndex.value))
  nextTick(() => {
    moduleRefs.value[selectedModule.value]?.scrollIntoView({ block: 'center' })
    slideRefs.value[selectedSlide.value]?.scrollIntoView({ block: 'center' })
  })
})

useEventListener('keydown', (e: KeyboardEvent) => {
  if (!showModuleOverview.value)
    return
  const m = activeModule.value
  let handled = true
  switch (e.key) {
    case 'ArrowDown':
      if (pane.value === 'modules')
        selectModule(selectedModule.value + 1)
      else if (m)
        selectedSlide.value = Math.min(m.slides.length - 1, selectedSlide.value + 1)
      break
    case 'ArrowUp':
      if (pane.value === 'modules')
        selectModule(selectedModule.value - 1)
      else
        selectedSlide.value = Math.max(0, selectedSlide.value - 1)
      break
    case 'ArrowRight':
    case 'Tab':
      pane.value = 'slides'
      break
    case 'ArrowLeft':
      pane.value = 'modules'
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
          </div>
          <div class="flex-auto" />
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
                </span>
                <span v-if="i === currentModuleIndex" class="mod-progress"><i :style="{ width: `${progress(i) * 100}%` }" /></span>
              </span>
              <button class="mod-go" title="Go to module start" @click.stop="go(m.start)">
                <div class="i-carbon:arrow-right" />
              </button>
            </li>
          </ol>

          <!-- Slides of the selected module -->
          <div v-if="activeModule" class="mo-scroll mo-slides">
            <div class="mo-slides-head">
              <span class="mo-slides-num">{{ String(selectedModule + 1).padStart(2, '0') }}</span>
              <TitleRenderer v-if="activeModule.titleNo" class="mo-slides-title" :no="activeModule.titleNo" />
              <span v-else class="mo-slides-title">{{ activeModule.name }}</span>
              <span class="mo-slides-meta">{{ activeModule.slides.length }} {{ activeModule.slides.length === 1 ? 'slide' : 'slides' }}</span>
              <button class="mo-slides-go" @click="go(activeModule.start)">
                Start <div class="i-carbon:arrow-right" />
              </button>
            </div>
            <ul class="m-0 p-0 list-none">
              <li
                v-for="(s, j) in activeModule.slides"
                :key="s.no"
                ref="slideRefs"
                class="slide-item"
                :class="{
                  'is-chapter': isChapterSlide(s),
                  'is-current': s.no === currentSlideNo,
                  'is-focused': pane === 'slides' && j === selectedSlide,
                }"
                @click="go(s.no)"
              >
                <span class="slide-no">{{ s.no }}</span>
                <TitleRenderer v-if="renderableTitle(s)" class="slide-title" :no="s.no" />
                <span v-else class="slide-title">{{ fallbackName(s) }}</span>
                <span v-if="s.no === currentSlideNo" class="slide-here">current</span>
              </li>
            </ul>
          </div>
        </div>

        <footer class="mo-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> select</span>
          <span><kbd>←</kbd><kbd>→</kbd> modules / slides</span>
          <span><kbd>1</kbd>–<kbd>9</kbd> module</span>
          <span><kbd>Enter</kbd> go</span>
          <span><kbd>Esc</kbd> close</span>
        </footer>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.mo-panel {
  --mo-accent: var(--slidev-theme-primary, #3ab9d5);
  --mo-line: rgb(128 128 128 / 0.18);
  --mo-soft: rgb(128 128 128 / 0.07);
  --mo-bg: #fff;
  width: min(1320px, 94vw);
  height: min(880px, 90vh);
  display: grid;
  grid-template-rows: max-content minmax(0, 1fr) max-content;
  border-radius: 14px;
  border: 1px solid var(--mo-line);
  box-shadow: 0 30px 80px -20px rgb(0 0 0 / 0.55);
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
  border-radius: 6px;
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
  border-radius: 10px;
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
  border-radius: 3px;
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
  border-radius: 3px;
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
  border-radius: 8px;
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
  border-radius: 999px;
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
  border-radius: 8px;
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
  border-radius: 999px;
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
  border-radius: 5px;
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
</style>
