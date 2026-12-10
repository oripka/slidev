<!--
Create a link in the presentation

Usage:

<Link :to="5" >Go to slide 5</Link>

<Link :to="5" title="Go to slide 5" />

In a PDF, a link to a slide the export leaves out (a trainer-only solution or debrief, a
skipped slide) is printed as plain text, and a list item that holds nothing but that link is
left out, so an index slide never names slides the reader cannot find in the PDF.
-->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useNav } from '../composables/useNav'
import { isSlidePrintable } from '../logic/slide-status'
import { getSlide } from '../logic/slides'

const props = defineProps<{
  to: number | string
  title?: string
}>()

const { isPrintMode } = useNav()

const targetPrinted = computed(() => {
  const route = getSlide(props.to)
  // Links to anything that is not a slide of this deck keep their behaviour.
  return !route || isSlidePrintable(route)
})

const omitted = ref<HTMLElement>()
onMounted(() => {
  const el = omitted.value
  const item = el?.closest('li')
  if (el && item && item.textContent?.trim() === el.textContent?.trim())
    item.style.display = 'none'
})
</script>

<template>
  <RouterLink v-if="!isPrintMode && title" :to="String(to)" @click="$event.target.blur()" v-html="title" />
  <RouterLink v-else-if="!isPrintMode && !title" :to="String(to)" @click="$event.target.blur()">
    <slot />
  </RouterLink>
  <span v-else-if="!targetPrinted && title" ref="omitted" class="slidev-link-unprinted" v-html="title" />
  <span v-else-if="!targetPrinted" ref="omitted" class="slidev-link-unprinted"><slot /></span>
  <a v-else-if="title" :href="`#${to}`" v-html="title" />
  <a v-else :href="`#${to}`"><slot /></a>
</template>
