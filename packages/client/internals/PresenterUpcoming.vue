<script setup lang="ts">
import type { SlideRoute } from '@slidev/types'
import { useElementSize } from '@vueuse/core'
import { computed, ref, useTemplateRef } from 'vue'
import { createClicksContextBase } from '../composables/useClicks'
import { useNav } from '../composables/useNav'
import { slideAspect } from '../env'
import { getNextNavigableSlide, isSlideOutOfSequence } from '../logic/slide-status'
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

const { slides } = useNav()

const upcoming = computed(() => {
  const list: SlideRoute[] = []
  let no = props.after
  while (list.length < slots.value) {
    const next = presenterUpcomingIncludesHidden.value
      ? slides.value.find(route => route.no > no)
      : getNextNavigableSlide(slides.value, no)
    if (!next)
      break
    list.push(next)
    no = next.no
  }
  return list
})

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
</script>

<template>
  <div class="h-full grid grid-rows-[minmax(0,1fr)_min-content]">
    <div
      ref="list"
      class="min-h-0 min-w-0 overflow-hidden p-2 lg:p-3"
    >
      <div
        class="h-full w-full grid content-center justify-center"
        :style="{
          gap: `${GAP}px`,
          gridTemplateColumns: `repeat(${layout.cols}, ${Math.max(0, layout.w)}px)`,
          gridAutoRows: `${Math.max(0, layout.h)}px`,
        }"
        >
        <div
          v-for="(route, i) in upcoming"
          :key="route.no"
          class="relative border border-main rounded overflow-hidden"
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
      </div>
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
