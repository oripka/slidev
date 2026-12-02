<script setup lang="ts">
// Review of the previous course day, for the presenter only (`logic/review.ts`): in the morning
// a bar offers the run, later a small button; during the run it shows the position.
import { computed } from 'vue'
import { useNav } from '../composables/useNav'
import { dismissReview, endReview, getReviewRunIndex, reviewDayLabel, reviewItems, reviewOpen, reviewResume, reviewRunLength, reviewRunning, reviewSuggested, startReview } from '../logic/review'

const { currentSlideNo, go } = useNav()

const runIndex = computed(() => getReviewRunIndex(currentSlideNo.value))
const current = computed(() => reviewItems.value.find(item => item.route.no === currentSlideNo.value))
const levels = computed(() => {
  const count: Record<string, number> = {}
  for (const item of reviewOpen.value)
    count[item.level] = (count[item.level] ?? 0) + 1
  return Object.entries(count).map(([level, n]) => `${n} ${level}`).join(' · ')
})
const resumeTitle = computed(() => {
  const route = reviewResume.value
  return route ? String(route.meta?.slide?.frontmatter?.title ?? route.meta?.slide?.title ?? '') : ''
})

function start() {
  const first = startReview(currentSlideNo.value)
  if (first)
    go(first.no)
}
function end() {
  const back = endReview()
  if (back)
    go(back.no)
}
function resume() {
  if (reviewResume.value)
    go(reviewResume.value.no)
}
</script>

<template>
  <div
    v-if="reviewRunning && runIndex >= 0"
    class="slidev-review-bar flex items-center gap-3 px3 py1 text-sm border-b border-main"
  >
    <span font-600>Review {{ runIndex + 1 }}/{{ reviewRunLength }}</span>
    <span v-if="current" op60>{{ current.level }}</span>
    <div flex-auto />
    <button type="button" class="slidev-review-btn" @mousedown.prevent @click="end">
      End review<template v-if="reviewResume">
        · back to {{ reviewResume.no }}
      </template>
    </button>
  </div>
  <div
    v-else-if="reviewSuggested"
    class="slidev-review-bar suggested flex items-center gap-3 px3 py1.5 text-sm border-b border-main"
  >
    <span font-600>Review of {{ reviewDayLabel }}</span>
    <span op60>{{ reviewOpen.length }} {{ reviewOpen.length === 1 ? 'question' : 'questions' }} · {{ levels }}</span>
    <div flex-auto />
    <button type="button" class="slidev-review-btn primary" @mousedown.prevent @click="start">
      Start review
    </button>
    <button
      v-if="reviewResume && reviewResume.no !== currentSlideNo"
      type="button" class="slidev-review-btn" :title="resumeTitle" @mousedown.prevent @click="resume"
    >
      Continue at {{ reviewResume.no }}
    </button>
    <button type="button" class="slidev-review-btn" @mousedown.prevent @click="dismissReview">
      Not today
    </button>
  </div>
  <div
    v-else-if="reviewOpen.length && !reviewRunning"
    class="slidev-review-bar flex items-center gap-3 px3 py0.5 text-xs border-b border-main"
  >
    <div flex-auto />
    <button type="button" class="slidev-review-btn op60 hover:op100" @mousedown.prevent @click="start">
      Review of {{ reviewDayLabel }} · {{ reviewOpen.length }}
    </button>
  </div>
</template>

<style scoped>
.slidev-review-btn { border: 1px solid var(--slidev-border-main, rgba(125, 125, 125, .35)); border-radius: 4px; padding: 1px 8px; }
.slidev-review-btn.primary { border-color: currentColor; font-weight: 600; }
.slidev-review-bar.suggested { background: rgba(125, 125, 125, .12); }
</style>
