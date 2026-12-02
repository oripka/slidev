<script setup lang="ts">
import CustomNavControls from '#slidev/custom-nav-controls'
import { computed, ref } from 'vue'
import { useDrawings } from '../composables/useDrawings'
import { useNav } from '../composables/useNav'
import { configs } from '../env'
import { isColorSchemaConfigured, isDark, toggleDark } from '../logic/dark'
import { prepDeliveryLevel } from '../logic/prep-session'
import { endReview, getReviewRunIndex, reviewAvailable, reviewDayLabel, reviewOpen, reviewRunLength, reviewRunning, reviewSuggested, startReview } from '../logic/review'
import { activeElement, fullscreen, hasViewerCssFilter, presenterLayout, showEditor, showInfoDialog, showPresenterCursor, toggleModuleOverview, toggleOverview, togglePresenterLayout } from '../state'
import { downloadPDF } from '../utils'
import HiddenSlidesChip from './HiddenSlidesChip.vue'
import IconButton from './IconButton.vue'
import MenuButton from './MenuButton.vue'
import Settings from './Settings.vue'
import SyncControls from './SyncControls.vue'

import VerticalDivider from './VerticalDivider.vue'

const props = defineProps({
  persist: {
    default: false,
  },
})

const {
  currentSlideNo,
  go,
  hasNext,
  hasPrev,
  isEmbedded,
  isPresenter,
  isPresenterAvailable,
  next,
  prev,
  total,
  enterPresenter,
  exitPresenter,
  togglePrep,
} = useNav()
const {
  brush,
  drawingEnabled,
} = useDrawings()

const { isFullscreen, toggle: toggleFullscreen } = fullscreen

const root = ref<HTMLDivElement>()
function onMouseLeave() {
  if (root.value && activeElement.value && root.value.contains(activeElement.value))
    activeElement.value.blur()
}

const barStyle = computed(() => props.persist
  ? 'text-$slidev-controls-foreground bg-transparent'
  : 'rounded-md bg-main shadow-xl border border-main')

// Review of the previous course day (`logic/review.ts`): start it, or leave it, from the play view too
const reviewIndex = computed(() => getReviewRunIndex(currentSlideNo.value))
function toggleReview() {
  const target = reviewRunning.value && reviewIndex.value >= 0 ? endReview() : startReview(currentSlideNo.value)
  if (target)
    go(target.no)
}
</script>

<template>
  <nav ref="root" class="flex flex-col">
    <div
      class="flex flex-wrap-reverse text-xl gap-0.5 p-1 lg:p-2"
      :class="barStyle"
      @mouseleave="onMouseLeave"
    >
      <!--
        First, so that it comes up right beside the corner dot of the play view.
        The presenter view names the hidden slides next to the current slide instead.
      -->
      <HiddenSlidesChip v-if="!isEmbedded && !isPresenter" class="mx1" />
      <IconButton v-if="!isEmbedded" :title="isFullscreen ? 'Close fullscreen' : 'Enter fullscreen'" @click="toggleFullscreen">
        <div v-if="isFullscreen" class="i-carbon:minimize" />
        <div v-else class="i-carbon:maximize" />
      </IconButton>
      <IconButton :class="{ disabled: !hasPrev }" title="Go to previous slide" @click="prev">
        <div class="i-carbon:arrow-left" />
      </IconButton>
      <IconButton :class="{ disabled: !hasNext }" title="Go to next slide" @click="next">
        <div class="i-carbon:arrow-right" />
      </IconButton>
      <IconButton v-if="!isEmbedded" title="Show slide overview" @click="toggleOverview()">
        <div class="i-carbon:apps" />
      </IconButton>
      <IconButton v-if="!isEmbedded" title="Show module overview" @click="toggleModuleOverview()">
        <div class="i-carbon:tree-view-alt" />
      </IconButton>
      <IconButton
        v-if="!isColorSchemaConfigured"
        :title="isDark ? 'Switch to light mode theme' : 'Switch to dark mode theme'"
        @click="toggleDark()"
      >
        <carbon-moon v-if="isDark" />
        <carbon-sun v-else />
      </IconButton>

      <VerticalDivider />

      <template v-if="!isEmbedded">
        <IconButton
          v-if="isPresenter"
          :title="showPresenterCursor ? 'Hide presenter cursor' : 'Show presenter cursor'"
          @click="showPresenterCursor = !showPresenterCursor"
        >
          <ph-cursor-fill v-if="showPresenterCursor" />
          <ph-cursor-duotone v-else />
        </IconButton>
      </template>

      <template v-if="__SLIDEV_FEATURE_DRAWINGS__ && (!configs.drawings.presenterOnly || isPresenter) && !isEmbedded">
        <IconButton class="relative" :title="drawingEnabled ? 'Hide drawing toolbar' : 'Show drawing toolbar'" @click="drawingEnabled = !drawingEnabled">
          <div class="i-carbon:pen" />
          <div
            v-if="drawingEnabled"
            class="absolute left-1 right-1 bottom-0 h-0.7 rounded-full"
            :style="{ background: brush.color }"
          />
        </IconButton>
        <VerticalDivider />
      </template>

      <template v-if="!isEmbedded">
        <IconButton v-if="isPresenter" title="Play Mode" @click="exitPresenter">
          <div class="i-carbon:presentation-file" />
        </IconButton>
        <IconButton v-if="__SLIDEV_FEATURE_PRESENTER__ && isPresenterAvailable" title="Presenter Mode" @click="enterPresenter">
          <div class="i-carbon:user-speaker" />
        </IconButton>

        <IconButton
          v-if="__DEV__ && __SLIDEV_FEATURE_PRESENTER__ && !isPresenter"
          class="relative"
          :title="prepDeliveryLevel === 'full' ? 'Preparation mode (P)' : `Preparation mode (P) · delivery level: ${prepDeliveryLevel}`"
          @click="togglePrep"
        >
          <div class="i-carbon:education" />
          <div v-if="prepDeliveryLevel !== 'full'" w-2 h-2 bg-primary rounded-full absolute top-0.5 right-0.5 />
        </IconButton>
        <IconButton
          v-if="!isPresenter && !isEmbedded && (reviewAvailable || reviewIndex >= 0)"
          class="aspect-ratio-initial flex items-center gap-1 px1"
          :class="reviewSuggested || reviewIndex >= 0 ? 'text-primary' : ''"
          :title="reviewIndex >= 0 ? `Review ${reviewIndex + 1}/${reviewRunLength} · end and go back` : reviewOpen.length ? `Start the review of ${reviewDayLabel} (${reviewOpen.length} questions)` : 'Review: all questions again'"
          @click="toggleReview"
        >
          <div class="i-carbon:help" />
          <span class="text-xs font-mono">{{ reviewIndex >= 0 ? `${reviewIndex + 1}/${reviewRunLength}` : (reviewOpen.length || '') }}</span>
        </IconButton>

        <IconButton
          v-if="__DEV__ && __SLIDEV_FEATURE_EDITOR__"
          :title="showEditor ? 'Hide editor' : 'Show editor'"
          class="lt-md:hidden"
          @click="showEditor = !showEditor"
        >
          <div class="i-carbon:text-annotation-toggle" />
        </IconButton>
      </template>

      <template v-if="!__DEV__">
        <IconButton v-if="configs.download" title="Download as PDF" @click="downloadPDF">
          <div class="i-carbon:download" />
        </IconButton>
      </template>

      <template v-if="__SLIDEV_FEATURE_BROWSER_EXPORTER__ && !isEmbedded && !isPresenter">
        <IconButton title="Browser Exporter" to="/export">
          <div class="i-carbon:document-pdf" />
        </IconButton>
      </template>

      <IconButton
        v-if="!isPresenter && configs.info && !isEmbedded"
        title="Show info"
        @click="showInfoDialog = !showInfoDialog"
      >
        <div class="i-carbon:information" />
      </IconButton>

      <template v-if="!isEmbedded">
        <VerticalDivider />

        <IconButton v-if="isPresenter" title="Toggle Presenter Layout" class="aspect-ratio-initial flex items-center" @click="togglePresenterLayout">
          <div class="i-carbon:template" />
          {{ presenterLayout }}
        </IconButton>

        <SyncControls v-if="__SLIDEV_FEATURE_PRESENTER__" />

        <MenuButton>
          <template #button>
            <IconButton title="More Options">
              <div class="i-carbon:settings-adjust" />
              <div v-if="hasViewerCssFilter" w-2 h-2 bg-primary rounded-full absolute top-0.5 right-0.5 />
            </IconButton>
          </template>
          <template #menu>
            <Settings />
          </template>
        </MenuButton>
      </template>

      <VerticalDivider v-if="!isEmbedded" />

      <div class="px2 my-auto">
        <span class="text-lg">{{ currentSlideNo }}</span>
        <span class="opacity-50 text-sm"> / {{ total }}</span>
      </div>

      <CustomNavControls />
    </div>
  </nav>
</template>
