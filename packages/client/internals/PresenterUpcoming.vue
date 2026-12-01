<script setup lang="ts">
import type { ClicksContext, SlideRoute } from '@slidev/types'
import { useElementSize } from '@vueuse/core'
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { createClicksContextBase } from '../composables/useClicks'
import { useNav } from '../composables/useNav'
import { slideAspect } from '../env'
import { getUpcomingSlides, isSlideOutOfSequence } from '../logic/slide-status'
import { presenterShowUpcoming, presenterUpcomingIncludesHidden } from '../state'
import IconButton from './IconButton.vue'
import SlideContainer from './SlideContainer.vue'
import SlideWrapper from './SlideWrapper.vue'

/**
 * Presenter panel that replaces "Next" and the speaker notes: the next step first, then the
 * slides that follow. By default it walks the presented sequence (like the presenter's
 * navigation); with "include hidden" it lists every following slide and marks the hidden ones.
 * A click jumps there; keys 1-9 do the same (see pages/presenter.vue).
 */
const props = withDefaults(defineProps<{
  /** What a step forward shows: the next slide, or the current one at its next click */
  nextRoute?: SlideRoute
  nextClicks?: ClicksContext
  /** Number of the slide shown as "Next"; the list continues after it */
  after: number
  /** Cells that fit without scrolling, the next step included */
  count?: number
  inFocus?: boolean
}>(), { count: 4, inFocus: true })

const { slides, go, next } = useNav()

// Lay the cells out in the grid (1 row, 1 column, 2 x 2 …) that gives the largest slides;
// each cell is a slide-shaped preview with a caption line below it.
const list = useTemplateRef<HTMLElement>('list')
const { width, height } = useElementSize(list)
const GAP = 8
const CAPTION = 22
const layout = computed(() => {
  const n = Math.max(1, props.count)
  const ratio = slideAspect.value
  let best = { cols: 1, rows: n, w: 0 }
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols)
    const w = Math.floor(Math.min(
      (width.value - GAP * (cols - 1)) / cols,
      ((height.value - GAP * (rows - 1)) / rows - CAPTION) * ratio,
    ))
    if (w > best.w)
      best = { cols, rows, w }
  }
  return { ...best, h: Math.floor(best.w / ratio) }
})

// A grid with a free cell gets one more slide; scrolling adds a row at a time. One row more
// than fits is always there, so the list can scroll. Previews render whole slides, so they
// are added as needed, up to MAX_AHEAD.
const MAX_AHEAD = 60
const extraRows = ref(1)
const slots = computed(() => Math.max(props.count, layout.value.cols * layout.value.rows))
const shownAfterNext = computed(() => Math.min(MAX_AHEAD, slots.value + extraRows.value * layout.value.cols - 1))

const upcoming = computed(() => getUpcomingSlides(slides.value, props.after, shownAfterNext.value, presenterUpcomingIncludesHidden.value))
// Slides further ahead show their final click: what they will hold, not their empty start.
// (The next step itself is shown exactly as it will appear.)
const FINAL_CLICK = 999
const contexts = computed(() => upcoming.value.map(route =>
  createClicksContextBase(ref(FINAL_CLICK), route.meta.slide?.frontmatter.clicksStart ?? 0, route.meta.clicks),
))

interface Cell {
  key: string
  route: SlideRoute
  clicks: ClicksContext
  isNext: boolean
}
const cells = computed<Cell[]>(() => [
  ...(props.nextRoute && props.nextClicks
    ? [{ key: 'next', route: props.nextRoute, clicks: props.nextClicks, isNext: true }]
    : []),
  ...upcoming.value.map((route, i) => ({ key: String(route.no), route, clicks: contexts.value[i], isNext: false })),
])

function onScroll() {
  const el = list.value
  if (!el || shownAfterNext.value >= MAX_AHEAD)
    return
  if (el.scrollTop + el.clientHeight >= el.scrollHeight - layout.value.h)
    extraRows.value++
}

// Previews show each slide as it ends up: entrance animations would replay on every step and
// leave the cells empty for a few seconds. Finite animations and transitions are fast-forwarded
// to their end (whatever their fill); looping ones keep running.
function settleAnimations() {
  for (const a of list.value?.getAnimations({ subtree: true }) ?? []) {
    const timing = a.effect?.getComputedTiming()
    if (timing && Number.isFinite(timing.endTime as number)) {
      try {
        a.finish()
      }
      catch {}
    }
  }
}
watch(cells, async () => {
  await nextTick()
  // twice: once for what is there now, once for animations that start a frame later
  settleAnimations()
  requestAnimationFrame(() => requestAnimationFrame(settleAnimations))
  setTimeout(settleAnimations, 300)
}, { immediate: true, flush: 'post' })

// When the rows do not fill the panel, add rows until it can scroll, so there is always a
// way further ahead.
watch([() => cells.value.length, width, height], async () => {
  await nextTick()
  const el = list.value
  // Only once the panel has a real size: while it measures 0 every check would add a row.
  if (el && layout.value.w > 0 && el.clientHeight > layout.value.h && el.scrollHeight <= el.clientHeight + 1 && shownAfterNext.value < MAX_AHEAD && upcoming.value.length >= shownAfterNext.value)
    extraRows.value++
}, { flush: 'post' })

// A new position starts again at the top.
watch(() => props.after, async () => {
  extraRows.value = 1
  await nextTick()
  list.value?.scrollTo({ top: 0 })
})

// Jump there; drop the focus so arrow and number keys keep working (shortcuts pause while a
// button is focused).
function open(cell: Cell, e: MouseEvent) {
  (e.currentTarget as HTMLElement | null)?.blur()
  if (cell.isNext)
    next()
  else
    go(cell.route.no)
}

function caption(cell: Cell) {
  const title = cell.route.meta.slide?.title || ''
  return cell.isNext ? `Next · ${title}` : `${cell.route.no} · ${title}`
}
</script>

<template>
  <div class="h-full grid grid-rows-[minmax(0,1fr)_min-content]">
    <div
      ref="list"
      class="upcoming-list min-h-0 min-w-0 overflow-y-auto overflow-x-hidden p-2 lg:p-3"
      @scroll.passive="onScroll"
    >
      <div
        class="min-h-full w-full grid justify-center"
        :style="{
          alignContent: 'safe center',
          gap: `${GAP}px`,
          gridTemplateColumns: `repeat(${layout.cols}, ${Math.max(0, layout.w)}px)`,
          gridAutoRows: `${Math.max(0, layout.h + CAPTION)}px`,
        }"
      >
        <button
          v-for="(cell, i) in cells"
          :key="cell.key"
          type="button"
          class="upcoming-cell grid text-left cursor-pointer rounded"
          :style="{ gridTemplateRows: `${Math.max(0, layout.h)}px ${CAPTION}px` }"
          :title="`${cell.isNext ? 'Go to next' : `Go to slide ${cell.route.no}`}${i < 9 ? ` (key ${i + 1})` : ''}`"
          @click="open(cell, $event)"
        >
          <div class="preview relative border border-main rounded overflow-hidden">
            <SlideContainer>
              <SlideWrapper
                :clicks-context="cell.clicks"
                :route="cell.route"
                render-context="previewNext"
              />
            </SlideContainer>
          </div>
          <div class="flex items-center gap-1.5 min-w-0 px0.5 text-xs leading-none">
            <span class="truncate" :class="cell.isNext ? 'text-primary' : 'op70'">{{ caption(cell) }}</span>
            <span v-if="isSlideOutOfSequence(cell.route)" class="flex-none op50">· hidden</span>
            <kbd v-if="i < 9" class="ml-auto flex-none px1 py0.5 rounded border border-main font-mono op60">{{ i + 1 }}</kbd>
          </div>
        </button>
      </div>
      <div v-if="!cells.length" class="h-full flex justify-center items-center text-gray-500">
        End of the presentation
      </div>
    </div>
    <div class="border-t border-main py-1 px-2 text-sm transition flex items-center gap-1" :class="inFocus ? '' : 'op25'">
      <IconButton title="Show next slide and speaker notes" @click="presenterShowUpcoming = false">
        <div class="i-carbon:notebook" />
      </IconButton>
      <IconButton
        :title="presenterUpcomingIncludesHidden ? 'Show only presented slides' : 'Include hidden slides'"
        :class="presenterUpcomingIncludesHidden ? 'text-primary' : ''"
        @click="presenterUpcomingIncludesHidden = !presenterUpcomingIncludesHidden"
      >
        <div :class="presenterUpcomingIncludesHidden ? 'i-carbon:view' : 'i-carbon:view-off'" />
      </IconButton>
      <span class="op50 text-xs ml1">Upcoming{{ presenterUpcomingIncludesHidden ? ' · incl. hidden' : '' }}</span>
    </div>
  </div>
</template>

<style scoped>
.upcoming-list {
  /* keep the width the same whether or not the scrollbar shows, so the layout does not jump */
  scrollbar-gutter: stable;
  scrollbar-width: thin;
  scrollbar-color: rgba(128, 128, 128, 0.5) transparent;
}

/* A visible scrollbar on the right, also where the system hides scrollbars until scrolling */
.upcoming-list::-webkit-scrollbar {
  width: 8px;
}

.upcoming-list::-webkit-scrollbar-thumb {
  border-radius: 4px;
  background: rgba(128, 128, 128, 0.45);
}

.upcoming-list::-webkit-scrollbar-thumb:hover {
  background: rgba(128, 128, 128, 0.7);
}

.upcoming-list::-webkit-scrollbar-track {
  background: transparent;
}

.upcoming-cell .preview :deep(.slidev-slide-container) {
  pointer-events: none;
}

.upcoming-cell:hover .preview,
.upcoming-cell:focus-visible .preview {
  outline: 2px solid var(--slidev-theme-primary);
  outline-offset: -2px;
}
</style>
