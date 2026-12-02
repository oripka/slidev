<script setup lang="ts">
import { useStyleTag } from '@vueuse/core'
import { computed, ref, shallowRef } from 'vue'
import { useDrawings } from '../composables/useDrawings'
import { useHideCursorIdle } from '../composables/useHideCursorIdle'
import { useNav } from '../composables/useNav'
import { useSwipeControls } from '../composables/useSwipeControls'
import { useWakeLock } from '../composables/useWakeLock'
import Controls from '../internals/Controls.vue'
import NavControls from '../internals/NavControls.vue'
import PresenterMouse from '../internals/PresenterMouse.vue'
import SlideContainer from '../internals/SlideContainer.vue'
import SlidesShow from '../internals/SlidesShow.vue'
import { onContextMenu } from '../logic/contextMenu'
import { useReviewLog } from '../logic/review'
import { registerShortcuts } from '../logic/shortcuts'
import { editorHeight, editorWidth, isEditorVertical, isScreenVertical, showEditor, viewerCssFilter, viewerCssFilterDefaults } from '../state'

const { next, prev, isPrintMode, isPlaying, isEmbedded, isCurrentSlideHidden, hiddenSlidesAhead, toggleHiddenSlides, currentSlideRoute } = useNav()
// Notes the slides shown today, for the review of the next course day
useReviewLog(currentSlideRoute, computed(() => isPlaying.value && !isPrintMode.value && !isEmbedded.value))
const hiddenSlidesHint = computed(() => {
  const count = hiddenSlidesAhead.value.length
  if (isCurrentSlideHidden.value)
    return 'Hidden slide: the arrow keys step through the hidden slides, a click or H returns to the regular ones'
  return `${count} hidden ${count === 1 ? 'slide follows' : 'slides follow'}: click or press H to open`
})
const { isDrawing } = useDrawings()

const root = ref<HTMLDivElement>()
function onClick(e: MouseEvent) {
  if (showEditor.value)
    return

  if (e.button === 0 && (e.target as HTMLElement)?.id === 'slide-container') {
    // click right to next, left to previous
    if ((e.pageX / window.innerWidth) > 0.5)
      next()
    else
      prev()
  }
}

useSwipeControls(root)
registerShortcuts()
if (__SLIDEV_FEATURE_WAKE_LOCK__)
  useWakeLock()
useHideCursorIdle(computed(() => isPlaying.value && !isEmbedded.value && !showEditor.value))

if (import.meta.hot) {
  useStyleTag(computed(() => showEditor.value
    ? `
    vite-error-overlay {
      --width: calc(100vw - ${isEditorVertical.value ? 0 : editorWidth.value}px);
      --height: calc(100vh - ${isEditorVertical.value ? editorHeight.value : 0}px);
      position: fixed;
      left: 0;
      top: 0;
      width: calc(var(--width) / var(--slidev-slide-scale));
      height: calc(var(--height) / var(--slidev-slide-scale));
      transform-origin: top left;
      transform: scale(var(--slidev-slide-scale));
    }`
    : '',
  ))
}

const persistNav = computed(() => isScreenVertical.value || showEditor.value)

const SideEditor = shallowRef<any>()
if (__DEV__ && __SLIDEV_FEATURE_EDITOR__)
  import('../internals/SideEditor.vue').then(v => SideEditor.value = v.default)

const contentStyle = computed(() => {
  let filter = ''

  if (viewerCssFilter.value.brightness !== viewerCssFilterDefaults.brightness)
    filter += `brightness(${viewerCssFilter.value.brightness}) `
  if (viewerCssFilter.value.contrast !== viewerCssFilterDefaults.contrast)
    filter += `contrast(${viewerCssFilter.value.contrast}) `
  if (viewerCssFilter.value.sepia !== viewerCssFilterDefaults.sepia)
    filter += `sepia(${viewerCssFilter.value.sepia}) `
  if (viewerCssFilter.value.hueRotate !== viewerCssFilterDefaults.hueRotate)
    filter += `hue-rotate(${viewerCssFilter.value.hueRotate}deg) `
  if (viewerCssFilter.value.invert)
    filter += 'invert(1) '

  return {
    filter,
  }
})
</script>

<template>
  <div
    id="page-root" ref="root" class="grid"
    :class="isEditorVertical ? 'grid-rows-[1fr_max-content]' : 'grid-cols-[1fr_max-content]'"
  >
    <SlideContainer
      :style="{ background: 'var(--slidev-slide-container-background, black)' }"
      is-main
      :content-style="contentStyle"
      @pointerdown="onClick"
      @contextmenu="onContextMenu"
    >
      <template #default>
        <SlidesShow render-context="slide" />
        <PresenterMouse />
      </template>
      <template #controls>
        <div
          v-if="!isPrintMode"
          class="slidev-nav-hover-area absolute bottom-0 left-0 transition duration-300 opacity-0 hover:opacity-100 focus-within:opacity-100 focus-visible:opacity-100"
          :class="[
            persistNav ? '!opacity-100 right-0' : 'opacity-0 p-2',
            isDrawing ? 'pointer-events-none' : '',
          ]"
        >
          <NavControls :persist="persistNav" />
        </div>
        <!--
          For the presenter only: says nothing about what is hidden. A click opens
          the hidden slides like the H key; the navigation bar, when it comes up,
          starts with the same button.
        -->
        <div
          v-if="!isPrintMode && !isEmbedded && !persistNav && (isCurrentSlideHidden || hiddenSlidesAhead.length)"
          class="slidev-hidden-slides-hint"
          :class="[
            isCurrentSlideHidden ? 'current' : '',
            hiddenSlidesAhead.length ? 'ahead' : '',
            isDrawing ? 'pointer-events-none' : '',
          ]"
          :title="hiddenSlidesHint"
          @mousedown.prevent
          @click="toggleHiddenSlides"
        >
          <div class="slidev-hidden-slides-dot" />
        </div>
      </template>
    </SlideContainer>
    <SideEditor v-if="SideEditor && showEditor" :resize="true" />
  </div>
  <Controls v-if="!isPrintMode" />
</template>

<style>
/*
 * A dot in the corner while hidden slides follow, a ring while a hidden slide
 * is shown, both when more follow. Readable on light and dark slides.
 */
.slidev-hidden-slides-hint {
  /* The corner around the dot takes the click */
  position: absolute;
  left: 0;
  bottom: 0;
  padding: 7px;
  cursor: pointer;
  mix-blend-mode: difference;
  opacity: 0.55;
  transition: opacity 0.3s;
}
.slidev-hidden-slides-hint:hover {
  opacity: 1;
}
/* The navigation bar covers the corner and starts with the same button */
.slidev-nav-hover-area:hover + .slidev-hidden-slides-hint,
.slidev-nav-hover-area:focus-within + .slidev-hidden-slides-hint {
  opacity: 0;
}
.slidev-hidden-slides-dot {
  width: 8px;
  height: 8px;
  box-sizing: border-box;
  border-radius: 50%;
}
.ahead > .slidev-hidden-slides-dot {
  background: radial-gradient(circle, #fff 0 2.6px, transparent 3.2px);
}
.current > .slidev-hidden-slides-dot {
  border: 1.5px solid #fff;
  background: none;
}
.current.ahead > .slidev-hidden-slides-dot {
  background: radial-gradient(circle, #fff 0 1.2px, transparent 1.8px);
}
</style>
