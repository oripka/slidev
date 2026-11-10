<script setup lang="ts">
import type { ClicksContext, SlideRoute } from '@slidev/types'
import { useEventListener } from '@vueuse/core'
import { computed, nextTick, ref, watch, watchEffect } from 'vue'
import { createFixedClicks } from '../composables/useClicks'
import { useLiveSlidePreviews } from '../composables/useLiveSlidePreviews'
import { useNav } from '../composables/useNav'
import { CLICKS_MAX } from '../constants'
import { pathPrefix, slideAspect } from '../env'
import { openContextMenu } from '../logic/contextMenu'
import { currentOverviewPage, overviewRowCount } from '../logic/overview'
import { isScreenshotSupported } from '../logic/screenshot'
import { isSlidePrintHidden, isSlideSkipped, isSlideSolution, useSlideStatusControls } from '../logic/slide-status'
import { snapshotManager } from '../logic/snapshot'
import { breakpoints, showOverview, windowSize } from '../state'
import DrawingPreview from './DrawingPreview.vue'
import IconButton from './IconButton.vue'
import SlideContainer from './SlideContainer.vue'
import SlideWrapper from './SlideWrapper.vue'

const nav = useNav()
const { currentSlideNo, go: goSlide, slides } = nav
const overviewSlideRefs: HTMLElement[] = []
const overviewElement = ref<HTMLElement | null>(null)
const hasOpened = ref(false)
const { register, rendered } = useLiveSlidePreviews(slides, overviewElement, showOverview)
const clicksContexts = new WeakMap<SlideRoute, ClicksContext>()
function getClicksContext(route: SlideRoute) {
  if (!clicksContexts.has(route))
    clicksContexts.set(route, createFixedClicks(route, CLICKS_MAX))
  return clicksContexts.get(route)!
}
const slideStatusControls = useSlideStatusControls()

function close() {
  showOverview.value = false
}

function go(page: number) {
  goSlide(page)
  close()
}

function focus(page: number) {
  if (page === currentOverviewPage.value)
    return true
  return false
}

function scrollToOverviewPage(behavior: ScrollBehavior = 'smooth') {
  const el = overviewSlideRefs[currentOverviewPage.value - 1]
  if (el)
    el.scrollIntoView({ behavior, block: 'center', inline: 'center' })
}

const xs = breakpoints.smaller('xs')
const sm = breakpoints.smaller('sm')

const padding = 4 * 16 * 2
const gap = 2 * 16
const cardWidth = computed(() => {
  if (xs.value)
    return windowSize.width.value - padding
  else if (sm.value)
    return (windowSize.width.value - padding - gap) / 2
  return 300
})

const rowCount = computed(() => {
  return Math.max(1, Math.floor((windowSize.width.value - padding + gap) / (cardWidth.value + gap)))
})

const keyboardBuffer = ref<string>('')
const slidesOverviewHref = computed(() => {
  const query = new URLSearchParams(location.search)
  query.set('slide', String(currentSlideNo.value))
  return `${pathPrefix}overview?${query}`
})

async function captureSlidesOverview() {
  showOverview.value = false
  await snapshotManager.startCapturing(nav)
  showOverview.value = true
}

function openSlideStatusMenu(ev: MouseEvent, route: SlideRoute) {
  const items = computed(() => slideStatusControls.getContextMenuItems(route))
  if (!items.value.length)
    return
  openContextMenu(ev.pageX, ev.pageY, items)
  ev.preventDefault()
  ev.stopPropagation()
}

useEventListener('keypress', (e) => {
  if (!showOverview.value) {
    keyboardBuffer.value = ''
    return
  }
  if (e.key === 'Enter') {
    e.preventDefault()
    if (keyboardBuffer.value) {
      go(+keyboardBuffer.value)
      keyboardBuffer.value = ''
    }
    else {
      go(currentOverviewPage.value)
    }
    return
  }
  const num = Number.parseInt(e.key.replace(/\D/g, ''))
  if (Number.isNaN(num)) {
    keyboardBuffer.value = ''
    return
  }
  if (!keyboardBuffer.value && num === 0)
    return

  keyboardBuffer.value += String(num)

  // beyond the number of slides, reset
  if (+keyboardBuffer.value > slides.value.length) {
    keyboardBuffer.value = ''
    return
  }

  const extactMatch = slides.value.findIndex(i => `/${i.no}` === keyboardBuffer.value)
  if (extactMatch !== -1)
    currentOverviewPage.value = extactMatch + 1

  // When the input number is the largest at the number of digits, we go to that page directly.
  if (+keyboardBuffer.value * 10 > slides.value.length) {
    go(+keyboardBuffer.value)
    keyboardBuffer.value = ''
  }
})

watchEffect(() => {
  // Watch currentPage, make sure every time we open overview,
  // we focus on the right page.
  currentOverviewPage.value = currentSlideNo.value
  // Watch rowCount, make sure up and down shortcut work correctly.
  overviewRowCount.value = rowCount.value
})

watch(showOverview, async (show) => {
  if (!show)
    return
  hasOpened.value = true
  await nextTick()
  scrollToOverviewPage('auto')
}, { immediate: true })

watch(currentOverviewPage, async () => {
  if (!showOverview.value)
    return
  await nextTick()
  scrollToOverviewPage()
})
</script>

<template>
  <Transition
    enter-active-class="duration-150 ease-out"
    enter-from-class="opacity-0 scale-102 !backdrop-blur-0px"
    leave-active-class="duration-200 ease-in"
    leave-to-class="opacity-0 scale-102 !backdrop-blur-0px"
  >
    <div
      v-if="hasOpened"
      v-show="showOverview"
      ref="overviewElement"
      class="fixed left-0 right-0 top-0 h-[calc(var(--vh,1vh)*100)] z-modal bg-main !bg-opacity-75 p-16 py-20 overflow-y-auto backdrop-blur-5px select-none"
      @click="close"
    >
      <div
        class="grid gap-y-4 gap-x-8 w-full"
        :style="`grid-template-columns: repeat(auto-fit,minmax(${cardWidth}px,1fr))`"
      >
        <div
          v-for="(route, idx) of slides"
          :key="route.no"
          :ref="el => { overviewSlideRefs[idx] = el as HTMLElement; register(idx, el as HTMLElement) }"
          class="relative"
          :style="{ minHeight: `${cardWidth / slideAspect + 2}px` }"
        >
          <div
            class="inline-block border rounded overflow-hidden bg-main hover:border-primary transition"
            :style="{ width: `${cardWidth + 2}px`, height: `${cardWidth / slideAspect + 2}px` }"
            :class="focus(idx + 1) ? 'border-primary ring-2 ring-primary ring-op35 shadow-lg' : 'border-main'"
            @click="go(route.no)"
            @contextmenu="openSlideStatusMenu($event, route)"
          >
            <div
              v-if="isSlideSkipped(route) || isSlidePrintHidden(route) || isSlideSolution(route)"
              class="absolute left-2 top-2 z-1 flex gap-1 text-[10px] font-bold uppercase tracking-wide pointer-events-none"
            >
              <span
                v-if="isSlideSkipped(route)"
                class="rounded bg-amber-500 text-black px-1.5 py-0.5 dark:bg-amber-400 dark:text-black"
              >
                Skip
              </span>
              <span
                v-if="isSlidePrintHidden(route)"
                class="rounded bg-sky-600 text-white px-1.5 py-0.5 dark:bg-sky-400 dark:text-black"
              >
                No PDF
              </span>
              <span
                v-if="isSlideSolution(route)"
                class="rounded bg-emerald-600 text-white px-1.5 py-0.5 dark:bg-emerald-400 dark:text-black"
              >
                Solution
              </span>
            </div>
            <SlideContainer
              v-if="rendered.has(idx)"
              :key="route.no"
              :no="route.no"
              :width="cardWidth"
              class="pointer-events-none"
            >
              <SlideWrapper
                :clicks-context="getClicksContext(route)"
                :route="route"
                render-context="overview"
              />
              <DrawingPreview :page="route.no" />
            </SlideContainer>
          </div>
          <div
            class="absolute top-0"
            :style="`left: ${cardWidth + 5}px`"
          >
            <template v-if="keyboardBuffer && String(idx + 1).startsWith(keyboardBuffer)">
              <span class="text-green font-bold">{{ keyboardBuffer }}</span>
              <span class="opacity-50">{{ String(idx + 1).slice(keyboardBuffer.length) }}</span>
            </template>
            <span v-else class="opacity-50">
              {{ idx + 1 }}
            </span>
          </div>
        </div>
      </div>
    </div>
  </Transition>
  <div
    v-show="showOverview"
    class="fixed top-4 right-4 z-modal text-gray-400 flex flex-col items-center gap-2"
  >
    <IconButton title="Close" class="text-2xl" @click="close">
      <div class="i-carbon:close" />
    </IconButton>
    <IconButton
      v-if="__SLIDEV_FEATURE_PRESENTER__"
      as="a"
      title="Slides Overview"
      target="_blank"
      :href="slidesOverviewHref"
      tab-index="-1"
      class="text-2xl"
    >
      <div class="i-carbon:list-boxes" />
    </IconButton>
    <IconButton
      v-if="__DEV__ && isScreenshotSupported"
      title="Capture slides as images"
      class="text-2xl"
      @click="captureSlidesOverview"
    >
      <div class="i-carbon:drop-photo" />
    </IconButton>
  </div>
</template>
