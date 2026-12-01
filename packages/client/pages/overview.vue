<script setup lang="ts">
import type { ClicksContext, SlideRoute } from '@slidev/types'
import { useHead } from '@unhead/vue'
import { computed, nextTick, onMounted, ref, shallowRef } from 'vue'
import { useRoute } from 'vue-router'
import { createFixedClicks } from '../composables/useClicks'
import { useLiveSlidePreviews } from '../composables/useLiveSlidePreviews'
import { useNav } from '../composables/useNav'
import { CLICKS_MAX } from '../constants'
import { pathPrefix, slideAspect, slidesTitle } from '../env'
import ClicksSlider from '../internals/ClicksSlider.vue'
import ContextMenu from '../internals/ContextMenu.vue'
import DrawingPreview from '../internals/DrawingPreview.vue'
import IconButton from '../internals/IconButton.vue'
import NoteEditable from '../internals/NoteEditable.vue'
import SlideContainer from '../internals/SlideContainer.vue'
import SlideWrapper from '../internals/SlideWrapper.vue'
import { openContextMenu } from '../logic/contextMenu'
import { isColorSchemaConfigured, isDark, toggleDark } from '../logic/dark'
import { isSlidePrintHidden, isSlideSkipped, isSlideSolution, useSlideStatusControls } from '../logic/slide-status'
import { getSlidePath } from '../logic/slides'

const cardWidth = 450

useHead({ title: `Overview - ${slidesTitle}` })

const { openInEditor, slides } = useNav()
const currentRoute = useRoute()
const slideStatusControls = useSlideStatusControls()

const blocks = new Map<number, HTMLElement>()
const overviewElement = ref<HTMLElement | null>(null)
const { register, rendered, visible: activeBlocks } = useLiveSlidePreviews(slides, overviewElement, ref(true))
const edittingNote = ref<number | null>(null)
const wordCounts = computed(() => slides.value.map(route => wordCount(route.meta?.slide?.note || '')))
const totalWords = computed(() => wordCounts.value.reduce((a, b) => a + b, 0))
const totalClicks = computed(() => slides.value.map(route => getSlideClicks(route)).reduce((a, b) => a + b, 0))

const activeSlide = shallowRef<SlideRoute>()
const clicksContextMap = new WeakMap<SlideRoute, ClicksContext>()
const selectedSlideNo = computed(() => {
  const raw = currentRoute.query.slide
  const slide = Number(Array.isArray(raw) ? raw[0] : raw)
  return Number.isInteger(slide) && slide >= 1 && slide <= slides.value.length
    ? slide
    : undefined
})

function getClicksContext(route: SlideRoute) {
  // We create a local clicks context to calculate the total clicks of the slide
  if (!clicksContextMap.has(route))
    clicksContextMap.set(route, createFixedClicks(route, CLICKS_MAX))
  return clicksContextMap.get(route)!
}

function getSlideClicks(route: SlideRoute) {
  return route.meta?.clicks || getClicksContext(route)?.total
}

// Everything a row reads from this page. Rows render again only when one of
// these changes: every batch of previews and every scroll step used to render
// all rows of the deck. The components inside a row update on their own.
function rowMemo(route: SlideRoute, idx: number) {
  return [
    rendered.value.has(idx),
    selectedSlideNo.value === route.no,
    activeSlide.value === route,
    edittingNote.value === route.no,
    wordCounts.value[idx],
    getSlideClicks(route),
    isSlideSkipped(route),
    isSlidePrintHidden(route),
    isSlideSolution(route),
    route.meta?.slide,
    slideAspect.value,
  ]
}

function toggleRoute(route: SlideRoute) {
  if (activeSlide.value === route)
    activeSlide.value = undefined
  else
    activeSlide.value = route
}

function wordCount(str: string) {
  const pattern = /[\w`'\-\u0392-\u03C9\u00C0-\u00FF\u0600-\u06FF\u0400-\u04FF]+|[\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF\u3040-\u309F\uAC00-\uD7AF]+/g
  const m = str.match(pattern)
  let count = 0
  if (!m)
    return 0
  for (let i = 0; i < m.length; i++) {
    if (m[i].charCodeAt(0) >= 0x4E00) {
      count += m[i].length
    }
    else {
      count += 1
    }
  }
  return count
}

function openSlideInNewTab(path: string) {
  const a = document.createElement('a')
  a.target = '_blank'
  a.href = pathPrefix + path.slice(1)
  a.click()
}

let scrollRequest = 0

async function scrollToSlide(idx: number, behavior: ScrollBehavior = 'smooth', block: ScrollLogicalPosition = 'start') {
  const el = blocks.get(idx)
  const container = overviewElement.value
  if (!el || !container)
    return
  const request = ++scrollRequest
  el.scrollIntoView({ behavior, block })
  // Rows away from the viewport only have an estimated height, so the target
  // moves while the rows around it are laid out. Correct until it rests.
  if (behavior === 'smooth') {
    await new Promise<void>((resolve) => {
      container.addEventListener('scrollend', () => resolve(), { once: true })
      setTimeout(resolve, 1500)
    })
  }
  let stable = 0
  for (let i = 0; i < 12 && stable < 2; i++) {
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    // A newer request took over
    if (request !== scrollRequest)
      return
    const before = container.scrollTop
    el.scrollIntoView({ behavior: 'auto', block })
    stable = Math.abs(container.scrollTop - before) < 1 ? stable + 1 : 0
  }
}

function onMarkerClick(e: MouseEvent, clicks: number, route: SlideRoute) {
  const ctx = getClicksContext(route)
  if (ctx.current === clicks)
    ctx.current = CLICKS_MAX
  else
    ctx.current = clicks
  e.preventDefault()
}

function openSlideStatusMenu(ev: MouseEvent, route: SlideRoute) {
  const items = computed(() => slideStatusControls.getContextMenuItems(route))
  if (!items.value.length)
    return
  openContextMenu(ev.pageX, ev.pageY, items)
  ev.preventDefault()
  ev.stopPropagation()
}

onMounted(() => {
  nextTick(() => {
    if (selectedSlideNo.value)
      scrollToSlide(selectedSlideNo.value - 1, 'auto', 'center')
  })
})
</script>

<template>
  <div class="h-screen w-screen of-hidden flex">
    <nav class="grid grid-rows-[auto_max-content] border-r border-main select-none max-h-full h-full">
      <div class="relative">
        <div class="absolute left-0 top-0 bottom-0 w-200 flex flex-col flex-auto items-end group p2 gap-1 max-h-full of-x-visible of-y-auto" style="direction:rtl">
          <div
            v-for="(route, idx) of slides"
            :key="route.no"
            v-memo="[activeBlocks.has(idx), selectedSlideNo === route.no, route.meta?.slide?.title]"
            class="relative"
            style="direction:ltr"
          >
            <button
              class="relative transition duration-300 w-8 h-8 rounded hover:bg-active hover:op100"
              :class="[
                activeBlocks.has(idx) ? 'op100 text-primary bg-gray:5' : 'op20',
                selectedSlideNo === route.no ? 'important:op100 ring-1 ring-primary text-primary' : '',
              ]"
              @click="scrollToSlide(idx)"
            >
              <div>{{ idx + 1 }}</div>
            </button>
            <div
              v-if="route.meta?.slide?.title"
              class="pointer-events-none select-none absolute left-110% top-50% translate-y--50% ws-nowrap z-label px2 slidev-glass-effect transition duration-400 op0 group-hover:op100"
              :class="activeBlocks.has(idx) ? 'text-primary' : 'text-main important-text-op-50'"
            >
              {{ route.meta?.slide?.title }}
            </div>
          </div>
        </div>
      </div>
      <div p2 border="t main">
        <IconButton
          v-if="!isColorSchemaConfigured"
          :title="isDark ? 'Switch to light mode theme' : 'Switch to dark mode theme'"
          @click="toggleDark()"
        >
          <carbon-moon v-if="isDark" />
          <carbon-sun v-else />
        </IconButton>
        <IconButton
          v-else
          :title="isDark ? 'Dark mode' : 'Light mode'"
          pointer-events-none op50
        >
          <carbon-moon v-if="isDark" />
          <carbon-sun v-else />
        </IconButton>
      </div>
    </nav>
    <main
      ref="overviewElement"
      class="flex-1 h-full of-auto"
      :style="`grid-template-columns: repeat(auto-fit,minmax(${cardWidth}px,1fr))`"
    >
      <div
        v-for="(route, idx) of slides"
        :key="route.no"
        :ref="el => { blocks.set(idx, el as HTMLElement); register(idx, el as HTMLElement) }"
        v-memo="rowMemo(route, idx)"
        class="slidev-overview-row relative border-t border-main of-hidden flex gap-4 min-h-50 group"
        :class="[idx === 0 ? 'pt5' : '', selectedSlideNo === route.no ? 'bg-primary:5' : '']"
      >
        <div class="select-none w-13 text-right my4 flex flex-col gap-1 items-end">
          <div
            class="text-3xl mb2"
            :class="selectedSlideNo === route.no ? 'op100 text-primary font-bold' : 'op20'"
          >
            {{ idx + 1 }}
          </div>
          <IconButton
            class="mr--3 op0 group-hover:op80"
            title="Play in new tab"
            @click="openSlideInNewTab(getSlidePath(route, false))"
          >
            <div class="i-carbon:presentation-file" />
          </IconButton>
          <IconButton
            v-if="__DEV__ && route.meta?.slide"
            class="mr--3 op0 group-hover:op80"
            title="Open in editor"
            @click="openInEditor(`${route.meta.slide.filepath}:${route.meta.slide.start}`)"
          >
            <div class="i-carbon:cics-program" />
          </IconButton>
        </div>
        <div class="flex flex-col gap-2 my5" :style="{ width: `${cardWidth}px` }">
          <div
            class="relative border rounded border-main overflow-hidden bg-main select-none h-max"
            :style="{ height: `${cardWidth / slideAspect + 2}px` }"
            :class="selectedSlideNo === route.no ? 'important:border-primary ring-2 ring-primary ring-op30' : ''"
            @dblclick="openSlideInNewTab(getSlidePath(route, false))"
            @contextmenu="openSlideStatusMenu($event, route)"
          >
            <div
              v-if="isSlideSkipped(route) || isSlidePrintHidden(route) || isSlideSolution(route)"
              class="absolute right-1.5 top-1.5 z-1 flex gap-1 text-[9px] leading-none font-bold uppercase tracking-wide pointer-events-none shadow-sm"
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
              :width="cardWidth"
              class="pointer-events-none important:[&_*]:select-none"
            >
              <SlideWrapper
                :clicks-context="getClicksContext(route)"
                :route="route"
                render-context="overview"
              />
              <DrawingPreview :page="route.no" />
            </SlideContainer>
          </div>
          <ClicksSlider
            v-if="getSlideClicks(route)"
            :active="activeSlide === route"
            :clicks-context="getClicksContext(route)"
            class="w-full mt-2"
            @dblclick="toggleRoute(route)"
            @click="activeSlide = route"
          />
        </div>
        <div class="py3 mt-0.5 mr--8 ml--4 op0 transition group-hover:op100">
          <IconButton
            title="Edit Note"
            class="rounded-full w-9 h-9 text-sm"
            :class="edittingNote === route.no ? 'important:op0' : ''"
            @click="edittingNote = route.no"
          >
            <div class="i-carbon:pen" />
          </IconButton>
        </div>
        <NoteEditable
          :no="route.no"
          class="max-w-250 w-250 text-lg rounded p3"
          :auto-height="true"
          :highlight="activeSlide === route"
          :editing="edittingNote === route.no"
          :clicks-context="getClicksContext(route)"
          @dblclick="edittingNote !== route.no ? edittingNote = route.no : null"
          @update:editing="edittingNote = null"
          @marker-click="(e, clicks) => onMarkerClick(e, clicks, route)"
        />
        <div
          v-if="wordCounts[idx] > 0"
          class="select-none absolute bottom-0 right-0 bg-main rounded-tl p2 op35 text-xs"
        >
          {{ wordCounts[idx] }} words
        </div>
      </div>
    </main>
    <div class="absolute top-0 right-0 px3 py1.5 border-b border-l rounded-lb bg-main border-main select-none">
      <div class="text-xs op50">
        {{ slides.length }} slides ·
        {{ totalClicks + slides.length - 1 }} clicks ·
        {{ totalWords }} words
      </div>
    </div>
    <ContextMenu />
  </div>
</template>

<style>
/* Rows far from the viewport keep their place but skip layout and paint. */
.slidev-overview-row {
  content-visibility: auto;
  contain-intrinsic-size: auto 320px;
}
</style>
