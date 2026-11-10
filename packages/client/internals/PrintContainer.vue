<script setup lang="ts">
import { provideLocal } from '@vueuse/core'
import { computed } from 'vue'
import { createFixedClicks } from '../composables/useClicks'
import { useFixedNav, useNav } from '../composables/useNav'
import { injectionSlideScale } from '../constants'
import { configs, slideAspect, slideWidth } from '../env'
import { getPrintClicks } from '../utils'
import PrintSlide from './PrintSlide.vue'
import PrintSlideClick from './PrintSlideClick.vue'

const props = defineProps<{
  width: number
}>()

const { slides, printRange, isPrintWithClicks } = useNav()

const width = computed(() => props.width)
const height = computed(() => props.width / slideAspect.value)

const screenAspect = computed(() => width.value / height.value)

const scale = computed(() => {
  if (screenAspect.value < slideAspect.value)
    return width.value / slideWidth.value
  return (height.value * slideAspect.value) / slideWidth.value
})

const className = computed(() => ({
  'select-none': !configs.selectable,
}))

provideLocal(injectionSlideScale, scale)
</script>

<template>
  <div id="print-container" :class="className">
    <div id="print-content">
      <template v-for="no of printRange" :key="no">
        <!-- Earlier click states first, in presenting order. With clicks every state is printed already. -->
        <template v-if="!isPrintWithClicks">
          <PrintSlideClick
            v-for="k of getPrintClicks(slides[no - 1])"
            :key="k"
            :nav="useFixedNav(slides[no - 1], createFixedClicks(slides[no - 1], k))"
          />
        </template>
        <PrintSlide :route="slides[no - 1]" />
      </template>
    </div>
  </div>
</template>
