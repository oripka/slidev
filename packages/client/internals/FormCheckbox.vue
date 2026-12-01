<script setup lang="ts">
defineProps<{
  disabled?: boolean
}>()

const value = defineModel<boolean>('modelValue', {
  type: Boolean,
})
</script>

<template>
  <div
    class="form-checkbox relative h-5 w-5 flex-none flex items-center justify-center rounded border transition-colors"
    :class="[
      value ? 'bg-primary border-primary text-white' : 'border-gray/40 hover:border-gray/70',
      disabled ? 'op40' : '',
    ]"
  >
    <div class="i-carbon:checkmark text-sm" :class="value ? '' : 'op0'" />
    <input
      v-model="value"
      type="checkbox"
      class="absolute inset-0 m-0 h-full w-full opacity-0"
      :class="disabled ? 'cursor-not-allowed' : 'cursor-pointer'"
      :disabled="disabled"
    >
  </div>
</template>

<style scoped>
.form-checkbox:has(input:focus-visible) {
  outline: 2px solid var(--slidev-theme-primary);
  outline-offset: 2px;
}
</style>
