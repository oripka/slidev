import { useLocalStorage } from '@vueuse/core'
import { ref, shallowRef } from 'vue'

/**
 * How much of the deck a session presents, from the tiers in the preparation
 * sidecars: everything, without the "if time" slides, or the core slides only.
 * It is a choice of the trainer for the day, kept in the browser, and changes
 * nothing in the deck files or in the PDFs.
 */
export type PrepDeliveryLevel = 'full' | 'no-if-time' | 'core'

export const prepDeliveryLevels: { value: PrepDeliveryLevel, label: string, hint: string }[] = [
  { value: 'full', label: 'Full', hint: 'Present every slide that is not skipped' },
  { value: 'no-if-time', label: 'No extras', hint: 'Pass over the "if time" slides' },
  { value: 'core', label: 'Core', hint: 'Pass over optional and "if time" slides' },
]

export const prepDeliveryLevel = useLocalStorage<PrepDeliveryLevel>('slidev-prep-delivery', 'full')

/** Slide numbers the delivery level takes out of the presented sequence. Filled by `logic/prep.ts`. */
export const prepSessionSkipped = shallowRef<ReadonlySet<number>>(new Set())

/** The preparation view walks through every tier, whatever the delivery level says. */
export const prepViewActive = ref(false)

export function isSlideSessionSkipped(no: number | undefined) {
  return no != null && !prepViewActive.value && prepSessionSkipped.value.has(no)
}
