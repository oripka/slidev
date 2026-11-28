import type { SlideRoute } from '@slidev/types'
import { slides } from '#slidev/slides'
import { computed, watch, watchEffect } from 'vue'
import { useSlideContext } from '../context'

export { slides }

// First slide per `routeAlias`. One shared computed reads the aliases of all
// slides once, instead of every lookup walking (and tracking) the whole deck.
const firstAliasIndex = computed(() => {
  const map = new Map<unknown, number>()
  slides.value.forEach((s, idx) => {
    const alias = s.meta.slide?.frontmatter.routeAlias
    if (alias != null && !map.has(alias))
      map.set(alias, idx)
  })
  return map
})

/** The first slide whose number or `routeAlias` matches, as a linear search would find it. */
export function getSlide(no: number | string) {
  const list = slides.value
  const numeric = +no - 1
  const byNo = Number.isInteger(numeric) && list[numeric]?.no === +no ? numeric : -1
  const byAlias = firstAliasIndex.value.get(no) ?? -1
  const idx = byNo >= 0 && byAlias >= 0 ? Math.min(byNo, byAlias) : Math.max(byNo, byAlias)
  return idx >= 0 ? list[idx] : undefined
}

export function getSlidePath(
  route: SlideRoute | number | string,
  presenter: boolean,
  exporting: boolean = false,
) {
  if (typeof route === 'number' || typeof route === 'string')
    route = getSlide(route)!
  const no = route.meta.slide?.frontmatter.routeAlias ?? route.no
  return exporting ? `/export/${no}` : presenter ? `/presenter/${no}` : `/${no}`
}

export function useIsSlideActive() {
  const { $page, $nav } = useSlideContext()
  // Use `$nav.value.currentSlideNo` rather than `useNav().currentSlideNo` to make it work in print/export mode. See https://github.com/slidevjs/slidev/issues/2310.
  return computed(() => $page.value === $nav.value.currentSlideNo)
}

export function onSlideEnter(cb: () => void) {
  const isActive = useIsSlideActive()
  watchEffect(() => isActive.value && cb())
}

export function onSlideLeave(cb: () => void) {
  const isActive = useIsSlideActive()
  watch(isActive, () => !isActive.value && cb())
}
