import type { SlideInfo } from './types'

declare module 'vite' {
  interface CustomEventMap {
    'slidev:update-slide': {
      no: number
      data: SlideInfo
      metadata?: Omit<SlideInfo, 'source'>
    }
    'slidev:update-note': {
      no: number
      note: string
      noteHTML: string
    }
  }
}
