<script setup lang="ts">
import type { SlideRoute } from '@slidev/types'
import { toRef } from 'vue'
import { useSlideStatusMenu } from '../logic/slide-status'
import FormCheckbox from './FormCheckbox.vue'
import FormItem from './FormItem.vue'

const props = defineProps<{
  route?: SlideRoute
}>()

const route = toRef(props, 'route')
const { canUpdate, options, set } = useSlideStatusMenu(route)
</script>

<template>
  <template v-if="canUpdate && route">
    <div class="h-1px opacity-5 bg-current w-full my2" />
    <div class="text-xs uppercase tracking-wider op50 pt1 pb0.5">
      Current slide
    </div>
    <FormItem v-for="option of options" :key="option.flag" :title="option.label">
      <FormCheckbox
        :model-value="option.enabled"
        :disabled="option.disabled"
        @update:model-value="set(option.flag, Boolean($event))"
      />
    </FormItem>
  </template>
</template>
