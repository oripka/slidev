<script setup lang="ts">
import { computed } from 'vue'
import { useNav } from '../composables/useNav'
import { describeHiddenSlides } from '../logic/slide-status'

const props = defineProps<{
  /** Name what is hidden in the label itself. For views that only the presenter sees. */
  detailed?: boolean
}>()

// The button takes no focus on a click (`mousedown.prevent`): shortcuts pause while a button has it
const { hiddenSlidesAhead, isCurrentSlideHidden, toggleHiddenSlides } = useNav()

const count = computed(() => hiddenSlidesAhead.value.length)
const kinds = computed(() => describeHiddenSlides(hiddenSlidesAhead.value))

const label = computed(() => {
  if (!props.detailed)
    return count.value ? String(count.value) : ''
  if (isCurrentSlideHidden.value)
    return count.value ? `Hidden slide · ${count.value} more` : 'Hidden slide'
  return `Hidden next: ${kinds.value}`
})

const title = computed(() => {
  if (isCurrentSlideHidden.value) {
    const more = count.value ? ` ${count.value} more hidden follow (${kinds.value}).` : ''
    return `This slide is outside the presented sequence.${more} The arrow keys step through the hidden slides, H returns to the regular ones.`
  }
  return count.value === 1
    ? `1 hidden slide follows (${kinds.value}). Press H to open it.`
    : `${count.value} hidden slides follow (${kinds.value}). Press H to open them.`
})
</script>

<template>
  <button
    v-if="isCurrentSlideHidden || count"
    type="button"
    class="slidev-hidden-slides-chip my-auto flex flex-none items-center gap-1 rounded border border-main px-1.5 py-0.5 text-xs leading-4"
    :class="isCurrentSlideHidden ? 'text-primary' : 'opacity-60 hover:opacity-100'"
    :title="title"
    @mousedown.prevent
    @click="toggleHiddenSlides"
  >
    <div :class="isCurrentSlideHidden ? 'i-carbon:view-off-filled' : 'i-carbon:view-off'" />
    <span v-if="label">{{ label }}</span>
  </button>
</template>
