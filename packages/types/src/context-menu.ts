import type { Component } from 'vue'

type ContextMenuOption = {
  action: () => void
  disabled?: boolean
  show?: boolean
} & (
  | {
    small?: false
    icon?: Component | string
    label: string | Component
    /** Draws a checkbox in place of the icon: an option that is on or off */
    checked?: boolean
  }
  | {
    small: true
    icon: Component | string
    label: string
  }
  )

export type ContextMenuItem = ContextMenuOption | 'separator'
