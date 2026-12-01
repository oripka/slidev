<script setup lang="ts">
import type { ClicksContext } from '@slidev/types'
import { computed } from 'vue'
import { useNav } from '../composables/useNav'

const props = defineProps<{
  clicksContext?: ClicksContext
  current?: number
}>()

// One segment per slide reads well for short decks. Each segment needs about 3px (gap and
// borders) even at zero width, so a long deck (over a thousand slides) would force the
// presenter wider than the screen; past this count the bar is one continuous strip.
const MAX_SEGMENTS = 80

const nav = useNav()
const clicksContext = computed(() => props.clicksContext ?? nav.clicksContext.value)
const current = computed(() => props.current ?? nav.currentSlideNo.value)
const { total } = nav

const segmented = computed(() => total.value - 1 <= MAX_SEGMENTS)
const clickFraction = computed(() => clicksContext.value.total === 0 ? 0 : clicksContext.value.current / (clicksContext.value.total + 1))
const progress = computed(() => total.value <= 1 ? 1 : Math.min(1, (current.value - 1 + clickFraction.value) / (total.value - 1)))
</script>

<template>
  <div v-if="segmented" class="relative flex gap-px min-w-0 overflow-hidden">
    <div
      v-for="i of total - 1"
      :key="i" class="border-x border-b border-main h-4px transition-all"
      :style="{ width: `${(1 / (total - 1) * 100)}%` }"
      :class="i < current ? 'bg-primary border-primary' : ''"
    >
      <Transition name="fade">
        <div
          v-if="i === current"
          class="h-full bg-primary op75 transition-all"
          :style="{ width: `${clickFraction * 100}%` }"
        />
      </Transition>
    </div>
  </div>
  <div v-else class="relative min-w-0 overflow-hidden border-b border-main h-4px">
    <div class="h-full bg-primary transition-all" :style="{ width: `${progress * 100}%` }" />
  </div>
</template>
