import type { SlideRoute } from '@slidev/types'
import type { DirectiveBinding, InjectionKey } from 'vue'
import { reactive } from 'vue'
import { configs } from './env'

export function getSlideClass(route?: SlideRoute, extra = '') {
  const classes = ['slidev-page', extra]

  const no = route?.meta?.slide?.no
  if (no != null)
    classes.push(`slidev-page-${no}`)

  return classes.filter(Boolean).join(' ')
}

/**
 * Which click states an export prints besides each slide's final state (`VITE_EXPORT_CLICKS`):
 * `all` (default) every earlier state, `listed` only the states a slide names in `printClicks`,
 * `final` none.
 */
export type PrintClicksMode = 'all' | 'listed' | 'final'

export function getPrintClicksMode(): PrintClicksMode {
  const value = String(import.meta.env.VITE_EXPORT_CLICKS ?? '').trim().toLowerCase()
  return value === 'listed' || value === 'final' ? value : 'all'
}

/**
 * Click totals of slides without `clicks: N` in the frontmatter (plain `v-click`), known only
 * once the slide is mounted. Filled by `PrintSlide`.
 */
export const printClickTotals = reactive<Record<number, number>>({})

/**
 * Extra click states to print before the slide's final state. A slide can name them
 * (`printClicks: [0, 2]`), switch them off (`printClicks: false`), or leave the choice to the
 * export, which by default prints every state before the last one.
 */
export function getPrintClicks(route?: SlideRoute): number[] {
  const mode = getPrintClicksMode()
  if (mode === 'final')
    return []
  const frontmatter = route?.meta?.slide?.frontmatter
  const value = frontmatter?.printClicks
  if (Array.isArray(value))
    return value.filter((n): n is number => Number.isInteger(n) && n >= 0)
  if (value === false || mode !== 'all' || !route)
    return []
  const total = Number(frontmatter?.clicks ?? printClickTotals[route.no] ?? 0)
  const start = Number(frontmatter?.clicksStart ?? 0)
  if (!Number.isInteger(total) || !Number.isInteger(start) || total <= start)
    return []
  return Array.from({ length: total - start }, (_, i) => start + i)
}

/** Handouts place the extra click states two per page. */
export const HANDOUT_VIEWS_PER_PAGE = 2

export function getHandoutViewPageCount(route?: SlideRoute) {
  return Math.ceil(getPrintClicks(route).length / HANDOUT_VIEWS_PER_PAGE)
}

export async function downloadPDF() {
  const { saveAs } = await import('file-saver')
  saveAs(
    typeof configs.download === 'string'
      ? configs.download
      : configs.exportFilename
        ? `${configs.exportFilename}.pdf`
        : `${import.meta.env.BASE_URL}slidev-exported.pdf`,
    `${configs.title}.pdf`,
  )
}

export function directiveInject<T = unknown>(dir: DirectiveBinding<any>, key: InjectionKey<T> | string, defaultValue?: T): T | undefined {
  return (dir.instance?.$ as any).provides[key as any] ?? defaultValue
}

export function directiveProvide<T = unknown>(dir: DirectiveBinding<any>, key: InjectionKey<T> | string, value?: T) {
  const instance = dir.instance?.$ as any
  if (instance) {
    let provides = instance.provides
    const parentProvides = instance.parent?.provides
    if (provides === parentProvides)
      provides = instance.provides = Object.create(parentProvides)
    provides[key as any] = value
  }
}
