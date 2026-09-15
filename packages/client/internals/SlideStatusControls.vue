<script setup lang="ts">
import type { SlideRoute } from '@slidev/types'
import { computed, toRef } from 'vue'
import { useSlideStatusMenu } from '../logic/slide-status'
import FormCheckbox from './FormCheckbox.vue'
import FormItem from './FormItem.vue'

const props = defineProps<{
  route?: SlideRoute
}>()

const route = toRef(props, 'route')
const {
  canUpdate,
  disabled,
  isUpdating,
  printHidden,
  skip,
} = useSlideStatusMenu(route)

const skipDisabled = computed(() => disabled.value || isUpdating(route.value, 'skip'))
const printHiddenDisabled = computed(() => disabled.value || isUpdating(route.value, 'print'))
</script>

<template>
  <template v-if="canUpdate && route">
    <div class="h-1px opacity-5 bg-current w-full my2" />
    <div class="text-xs op50 px1">
      Current Slide
    </div>
    <FormItem title="Skip">
      <FormCheckbox v-model="skip" :disabled="skipDisabled" />
    </FormItem>
    <FormItem title="Hide from PDF">
      <FormCheckbox v-model="printHidden" :disabled="printHiddenDisabled" />
    </FormItem>
  </template>
</template>
