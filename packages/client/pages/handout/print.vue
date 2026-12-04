<script setup lang="ts">
import type { Ref } from 'vue'
import HandoutCover from '#slidev/global-components/handout-cover'
import HandoutEnding from '#slidev/global-components/handout-ending'
import { useElementSize } from '@vueuse/core'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, watchEffect } from 'vue'
import { useRoute } from 'vue-router'
import { useNav } from '../../composables/useNav'
import { useHandoutPageSetup } from '../../composables/usePrintStyles'
import { themeVars } from '../../env'
import PrintContainerHandout from '../../internals/PrintContainerHandout.vue'
import { windowSize } from '../../state'

const PAGE_BREAK_AFTER_REGEX = /page-break-after\s*:\s*always/i
const BREAK_AFTER_PAGE_REGEX = /break-after\s*:\s*page/i

const { isPrintMode, printRange } = useNav()

useHandoutPageSetup()

const root = ref<HTMLElement | null>(null)
const { width: rootWidth } = useElementSize(root)
const route = useRoute()
const includeCover = computed(() => route.query.cover != null)
const includeEnding = computed(() => route.query.ending != null)

// Reading view (`?spread`, screen only): the handout pages lie side by side on a grey desk, two
// in a row by default (`?spread=1` for one), scaled to the window. Printing and the PDF export
// do not use it.
const spread = computed(() => 'spread' in route.query)
const spreadColumns = ref(route.query.spread === '1' ? 1 : 2)
const spreadZoom = ref(1)
let spreadPageWidth = 0
function fitSpread() {
  if (!spread.value)
    return
  // Measured once, before any zoom is applied
  if (!spreadPageWidth)
    spreadPageWidth = root.value?.querySelector<HTMLElement>('.slidev-handout-page')?.offsetWidth ?? 0
  if (!spreadPageWidth)
    return
  const gap = 28
  const available = document.documentElement.clientWidth - 8 - 2 * gap - (spreadColumns.value - 1) * gap
  spreadZoom.value = Math.min(1.6, available / (spreadColumns.value * spreadPageWidth))
}
watch(spreadColumns, fitSpread)
onMounted(() => {
  if (!spread.value)
    return
  window.addEventListener('resize', fitSpread)
  const timer = setInterval(() => {
    fitSpread()
    if (spreadPageWidth)
      clearInterval(timer)
  }, 200)
  onBeforeUnmount(() => {
    clearInterval(timer)
    window.removeEventListener('resize', fitSpread)
  })
})
const coverRoot = ref<HTMLElement | null>(null)
const endingRoot = ref<HTMLElement | null>(null)
const pageOffset = ref(0)
const endingPageCount = ref(0)
const slidePageCount = ref(printRange.value.length)
// Pages printed before this tab: set by the PDF export when it renders a large deck in parts.
const partOffset = ref(0)

const endingPageDisplayCount = computed(() => includeEnding.value ? endingPageCount.value : 0)
const endingPageStart = computed(() => partOffset.value + pageOffset.value + slidePageCount.value + 1)
const totalPageCount = computed(() => partOffset.value + pageOffset.value + slidePageCount.value + endingPageDisplayCount.value)

if (typeof window !== 'undefined') {
  (window as any).__slidevHandout = {
    pageCount: () => pageOffset.value + slidePageCount.value + endingPageDisplayCount.value,
    setStart: (n: number) => {
      partOffset.value = Math.max(0, n - 1)
    },
  }
}

watchEffect(() => {
  const html = document.body.parentNode as HTMLElement
  if (isPrintMode.value)
    html.classList.add('print')
  else
    html.classList.remove('print')
})

function detectPageBlocks(el: HTMLElement | null, fallback: number) {
  if (!el)
    return fallback
  const hasContent = el.childElementCount > 0
  const selectors = ['.break-after-page', '[data-handout-page]']
  const candidates = new Set<HTMLElement>(Array.from(el.querySelectorAll<HTMLElement>(selectors.join(','))))
  const inlineBreaks = Array.from(el.querySelectorAll<HTMLElement>('[style]')).filter((node) => {
    const style = node.getAttribute('style') || ''
    return PAGE_BREAK_AFTER_REGEX.test(style) || BREAK_AFTER_PAGE_REGEX.test(style)
  })
  inlineBreaks.forEach(node => candidates.add(node))
  if (candidates.size > 0)
    return candidates.size
  const directChildren = Array.from(el.children).filter((node): node is HTMLElement => node instanceof HTMLElement)
  const directCount = directChildren.filter(node => node.classList.contains('break-after-page') || node.hasAttribute('data-handout-page')).length
  if (directCount > 0)
    return directCount
  return hasContent ? Math.max(1, fallback) : fallback
}

function recountCoverPages() {
  if (!includeCover.value) {
    pageOffset.value = 0
    return
  }
  pageOffset.value = Math.max(1, detectPageBlocks(coverRoot.value, 1))
}

function recountEndingPages() {
  if (!includeEnding.value) {
    endingPageCount.value = 0
    return
  }
  endingPageCount.value = detectPageBlocks(endingRoot.value, 0)
}

function setupMutationObserver(target: Ref<HTMLElement | null>, callback: () => void) {
  if (typeof MutationObserver === 'undefined')
    return
  let observer: MutationObserver | null = null
  watch(target, (el) => {
    observer?.disconnect()
    if (el) {
      observer = new MutationObserver(() => callback())
      observer.observe(el, { childList: true, subtree: true, attributes: true })
    }
  }, { immediate: true })
  onBeforeUnmount(() => observer?.disconnect())
}

setupMutationObserver(coverRoot, () => recountCoverPages())
setupMutationObserver(endingRoot, () => recountEndingPages())

onMounted(async () => {
  await nextTick()
  recountCoverPages()
  recountEndingPages()
})

watchEffect(() => {
  // Recount when toggling cover or when printing state changes
  if (isPrintMode.value) {
    recountCoverPages()
    recountEndingPages()
  }
})

watch(includeCover, async () => {
  await nextTick()
  recountCoverPages()
})

watch(includeEnding, async () => {
  await nextTick()
  recountEndingPages()
})
</script>

<template>
  <div v-if="spread" class="slidev-handout-spread-bar">
    <button type="button" :class="{ 'is-on': spreadColumns === 1 }" title="One page per row" @click="spreadColumns = 1">
      1 page
    </button>
    <button type="button" :class="{ 'is-on': spreadColumns === 2 }" title="Two pages side by side" @click="spreadColumns = 2">
      2 pages
    </button>
  </div>
  <div
    id="page-root" ref="root"
    :class="{ 'slidev-handout-spread': spread }"
    :style="[themeVars, spread ? { '--handout-spread-zoom': String(spreadZoom) } : {}]"
  >
    <!-- Optional cover block(s) when ?cover is present -->
    <div v-if="includeCover" ref="coverRoot" class="slidev-handout-extra-root">
      <HandoutCover />
    </div>
    <PrintContainerHandout
      class="w-full h-full"
      :width="rootWidth || windowSize.width.value"
      :page-offset="partOffset + pageOffset"
      @page-count-change="slidePageCount = $event"
    />
    <div v-if="includeEnding" ref="endingRoot" class="slidev-handout-extra-root">
      <HandoutEnding
        :page-start="endingPageStart"
        :page-count="endingPageDisplayCount"
        :total-pages="totalPageCount"
        :cover-count="pageOffset"
        :slide-count="slidePageCount"
      />
    </div>
  </div>
</template>

<style>
html.print,
html.print body,
html.print #app {
  height: auto;
  overflow: auto;
}
/* Force white paper background in print */
html.print,
html.print body {
  background: #ffffff !important;
  color-scheme: light;
}
html.print #page-root {
  height: auto;
  /* Allow content to extend across multiple printed pages */
  overflow: visible;
}
html.print .slidev-handout-extra-root {
  background: #fff;
  color: #111827;
}
html.print * {
  -webkit-print-color-adjust: exact;
}
html.print {
  width: 100%;
  height: 100%;
  overflow: visible;
}
html.print body {
  margin: 0 auto;
  border: 0;
  padding: 0;
  float: none;
  overflow: visible;
}

/* Cover/ending content may contain their own break-after-page blocks to form pages */

/* Reading view: pages side by side on a desk. Screen only. */
.slidev-handout-spread-bar { display: none; }
@media screen {
  html.print:has(.slidev-handout-spread),
  html.print:has(.slidev-handout-spread) body {
    background: #3f4651 !important;
  }
  html.print .slidev-handout-spread #print-container,
  html.print .slidev-handout-spread #print-content {
    background: transparent !important;
  }
  html.print .slidev-handout-spread #print-content {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 28px;
    padding: 28px;
    zoom: var(--handout-spread-zoom, 1);
    background: transparent !important;
  }
  .slidev-handout-spread .slidev-handout-page {
    flex: none;
    background: #fff;
    box-shadow: 0 2px 14px rgba(0, 0, 0, 0.45);
  }
  .slidev-handout-spread-bar {
    position: fixed;
    top: 10px;
    right: 14px;
    z-index: 50;
    display: flex;
    gap: 4px;
  }
  .slidev-handout-spread-bar button {
    padding: 4px 10px;
    font: 600 12px/1.3 system-ui, sans-serif;
    color: #111;
    background: #fff;
    border: 1px solid #111;
    border-radius: 4px;
    cursor: pointer;
  }
  .slidev-handout-spread-bar button.is-on { color: #fff; background: #111; }
}
</style>
