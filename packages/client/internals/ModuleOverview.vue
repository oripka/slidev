<script setup lang="ts">
import TitleRenderer from '#slidev/title-renderer'
import { useEventListener } from '@vueuse/core'
import { computed, nextTick, ref, watch } from 'vue'
import { useNav } from '../composables/useNav'
import { getSlideModules, isChapterSlide } from '../logic/modules'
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
      class="fixed inset-0 z-modal flex items-center justify-center p-6 bg-black/40 backdrop-blur-2"
      @click.self="close"
    >
      <div
        class="slidev-module-overview bg-main text-main shadow-xl border border-main rounded-lg w-full max-w-240 h-full max-h-160 grid grid-rows-[max-content_1fr_max-content] overflow-hidden"
      >
        <header class="flex items-center gap-3 px-5 py-3 border-b border-main">
          <div class="i-carbon:tree-view-alt text-lg op70" />
          <div class="font-semibold">
            Modules
          </div>
          <div class="text-sm op50">
            {{ modules.length }} modules · {{ slides.length }} slides
          </div>
          <div class="flex-auto" />
          <button class="slidev-icon-btn" title="Close" @click="close">
            <div class="i-carbon:close" />
          </button>
        </header>

        <div class="grid grid-cols-[minmax(0,5fr)_minmax(0,6fr)] min-h-0">
          <!-- Modules -->
          <ol class="overflow-y-auto border-r border-main p-2 m-0 list-none">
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
              <span class="mod-num">{{ m.num ?? i + 1 }}</span>
              <span class="mod-body">
                <span class="mod-name">{{ m.name }}</span>
                <span class="mod-meta">
                  {{ m.start === m.end ? m.start : `${m.start}–${m.end}` }}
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
          <div v-if="activeModule" class="overflow-y-auto p-2">
            <div class="px-3 pt-2 pb-3 flex items-baseline gap-2">
              <span class="font-semibold">{{ activeModule.name }}</span>
              <span class="text-xs op50">{{ activeModule.slides.length }} slides</span>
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
                <TitleRenderer class="slide-title" :no="s.no" />
                <div v-if="s.no === currentSlideNo" class="i-carbon:location-filled text-xs text-primary" />
              </li>
            </ul>
          </div>
        </div>

        <footer class="px-5 py-2 border-t border-main text-xs op60 flex flex-wrap gap-x-4 gap-y-1">
          <span><kbd>↑</kbd><kbd>↓</kbd> select</span>
          <span><kbd>→</kbd><kbd>←</kbd> modules / slides</span>
          <span><kbd>1</kbd>–<kbd>9</kbd> module</span>
          <span><kbd>Enter</kbd> go</span>
          <span><kbd>Esc</kbd> close</span>
        </footer>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.mod-item {
  display: grid;
  grid-template-columns: 2.4rem 1fr auto;
  align-items: center;
  gap: 0.75rem;
  padding: 0.55rem 0.6rem;
  border-radius: 0.4rem;
  cursor: pointer;
  border: 1px solid transparent;
}
.mod-item:hover {
  background: rgb(156 163 175 / 0.08);
}
.mod-item.is-selected {
  background: rgb(156 163 175 / 0.14);
}
.mod-item.is-focused {
  border-color: var(--slidev-theme-primary);
}
.mod-num {
  display: grid;
  place-items: center;
  height: 2rem;
  border-radius: 0.35rem;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.8rem;
  font-weight: 700;
  background: rgb(156 163 175 / 0.16);
}
.mod-item.is-current .mod-num {
  background: var(--slidev-theme-primary);
  color: #fff;
}
.mod-body {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.mod-name {
  font-weight: 600;
  font-size: 0.92rem;
  line-height: 1.25;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mod-meta {
  font-size: 0.72rem;
  opacity: 0.55;
}
.mod-progress {
  display: block;
  height: 3px;
  margin-top: 0.3rem;
  border-radius: 3px;
  background: rgb(156 163 175 / 0.2);
  overflow: hidden;
}
.mod-progress i {
  display: block;
  height: 100%;
  background: var(--slidev-theme-primary);
}
.mod-go {
  opacity: 0;
  padding: 0.3rem;
  border-radius: 0.3rem;
}
.mod-item:hover .mod-go,
.mod-item.is-selected .mod-go {
  opacity: 0.6;
}
.mod-go:hover {
  opacity: 1 !important;
  background: rgb(156 163 175 / 0.2);
}

.slide-item {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.35rem 0.75rem;
  border-radius: 0.35rem;
  cursor: pointer;
  border: 1px solid transparent;
  font-size: 0.88rem;
}
.slide-item:hover {
  background: rgb(156 163 175 / 0.1);
}
.slide-item.is-focused {
  border-color: var(--slidev-theme-primary);
}
.slide-item.is-current {
  background: rgb(156 163 175 / 0.16);
}
.slide-item.is-chapter {
  margin-top: 0.4rem;
  font-weight: 700;
}
.slide-item:not(.is-chapter) {
  padding-left: 1.5rem;
}
.slide-no {
  flex: none;
  width: 2.2rem;
  text-align: right;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.75rem;
  opacity: 0.5;
}
.slide-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
kbd {
  display: inline-block;
  min-width: 1.2rem;
  padding: 0 0.25rem;
  margin-right: 0.15rem;
  text-align: center;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  border: 1px solid rgb(156 163 175 / 0.4);
  border-radius: 0.25rem;
}
</style>
