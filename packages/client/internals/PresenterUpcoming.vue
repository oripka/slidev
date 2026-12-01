<script setup lang="ts">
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
 * Presenter panel in place of the speaker notes: the slides that follow the one shown under
 * "Next". By default it walks the presented sequence (like the presenter's navigation);
 * with "include hidden" it lists every following slide and marks the hidden ones.
 */
const props = withDefaults(defineProps<{
  /** Number of the slide shown under "Next" (the current one while it still has clicks) */
  after: number
  count?: number
  inFocus?: boolean
}>(), { count: 3, inFocus: true })

const { slides, go } = useNav()

const upcoming = computed(() => getUpcomingSlides(slides.value, props.after, shown.value, presenterUpcomingIncludesHidden.value))

// Jump there; drop the focus so arrow and number keys keep working (shortcuts pause while a
// button is focused).
function jump(no: number, e: MouseEvent) {
  (e.currentTarget as HTMLElement | null)?.blur()
  go(no)
}

// Each preview shows the slide before its first click.
const contexts = computed(() => upcoming.value.map(route =>
  createClicksContextBase(ref(0), route.meta.slide?.frontmatter.clicksStart ?? 0, route.meta.clicks),
))

// Lay the previews out in the grid (1 row, 1 column, or e.g. 2 x 2) that gives the largest
// slides in this panel; each cell is cut to the slide's aspect ratio, so no frame space is left.
const list = useTemplateRef<HTMLElement>('list')
const { width, height } = useElementSize(list)
const GAP = 8
const layout = computed(() => {
  const n = Math.max(1, props.count)
  const ratio = slideAspect.value
  let best = { cols: 1, rows: n, w: 0 }
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols)
    const w = Math.floor(Math.min(
      (width.value - GAP * (cols - 1)) / cols,
      ((height.value - GAP * (rows - 1)) / rows) * ratio,
    ))
    if (w > best.w)
      best = { cols, rows, w }
  }
  return { ...best, h: Math.floor(best.w / ratio) }
})

// A grid with a free cell (3 slides in 2 x 2) gets one more upcoming slide instead.
const slots = computed(() => Math.max(props.count, layout.value.cols * layout.value.rows))

// Scrolling shows further slides: one row more than fits is always there (so the list can
// scroll), and each time the end comes into view another row is added, up to MAX_AHEAD.
// Previews render whole slides, so they are added as needed rather than all at once.
const MAX_AHEAD = 60
const extraRows = ref(1)
const shown = computed(() => Math.min(MAX_AHEAD, slots.value + extraRows.value * layout.value.cols))

function onScroll() {
  const el = list.value
  if (!el || shown.value >= MAX_AHEAD)
    return
  if (el.scrollTop + el.clientHeight >= el.scrollHeight - layout.value.h)
    extraRows.value++
}

// A new position starts again at the top.
watch(() => props.after, async () => {
  extraRows.value = 1
  await nextTick()
  list.value?.scrollTo({ top: 0 })
})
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
          gridAutoRows: `${Math.max(0, layout.h)}px`,
        }"
      >
        <button
          v-for="(route, i) in upcoming"
          :key="route.no"
          type="button"
          class="upcoming-cell relative border border-main rounded overflow-hidden text-left cursor-pointer"
          :title="`Go to slide ${route.no}${i < 8 ? ` (key ${i + 2})` : ''}`"
          @click="jump(route.no, $event)"
        >
          <SlideContainer>
            <SlideWrapper
              :clicks-context="contexts[i]"
              :route="route"
              render-context="previewNext"
            />
          </SlideContainer>
          <div class="absolute left-0 top-0 bg-main border-b border-r border-main px1.5 py0.5 op60 text-xs font-mono">
            {{ route.no }}<template v-if="isSlideOutOfSequence(route)">
              · hidden
            </template>
          </div>
          <kbd v-if="i < 8" class="absolute right-1 top-1 px1.5 rounded bg-main border border-main text-xs font-mono op70">{{ i + 2 }}</kbd>
        </button>
      </div>
      <div v-if="!upcoming.length" class="h-full flex justify-center items-center text-gray-500">
        No more slides
      </div>
    </div>
    <div class="border-t border-main py-1 px-2 text-sm transition flex items-center gap-1" :class="inFocus ? '' : 'op25'">
      <IconButton title="Show speaker notes" @click="presenterShowUpcoming = false">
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
}

.upcoming-cell :deep(.slidev-slide-container) {
  pointer-events: none;
}

.upcoming-cell:hover,
.upcoming-cell:focus-visible {
  outline: 2px solid var(--slidev-theme-primary);
  outline-offset: -2px;
}
</style>
