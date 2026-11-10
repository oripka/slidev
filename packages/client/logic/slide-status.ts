import type { ContextMenuItem, SlideRoute } from '@slidev/types'
import type { Ref } from 'vue'
import { computed, ref } from 'vue'

export type SlideStatusFlag = 'skip' | 'print'
export type SlideStatusPatch = Record<string, true | null>

type RouteWithSlideFrontmatter = SlideRoute & {
  meta?: {
    slide?: {
      frontmatter?: Record<string, any>
    }
  }
}

export function getSlideFrontmatter(route: SlideRoute | undefined) {
  return (route as RouteWithSlideFrontmatter | undefined)?.meta?.slide?.frontmatter ?? {}
}

export function isSlideSkipped(route: SlideRoute | undefined) {
  return Boolean(getSlideFrontmatter(route).skip)
}

/**
 * `solution: true` marks a slide that holds the answer to an exercise. Sequential navigation
 * passes over it (it stays reachable from the overview and by slide number), and PDF exports
 * leave it out unless the export asks for solutions (`VITE_EXPORT_SOLUTIONS=true`).
 * `solution: debrief` is the same for exports but stays in the presented sequence: a debrief
 * the trainer walks through after the exercise.
 */
export function isSlideSolution(route: SlideRoute | undefined) {
  return Boolean(getSlideFrontmatter(route).solution)
}

/** A solution that sequential navigation passes over (`solution: true`, not `solution: debrief`). */
export function isSlideSolutionHidden(route: SlideRoute | undefined) {
  const solution = getSlideFrontmatter(route).solution
  return Boolean(solution) && solution !== 'debrief'
}

const TRUTHY = new Set(['1', 'true', 'yes', 'on'])

export function isSolutionExport() {
  return TRUTHY.has(String(import.meta.env.VITE_EXPORT_SOLUTIONS ?? '').trim().toLowerCase())
}

/** Skipped slides and solution slides are not part of the presented sequence. */
export function isSlideOutOfSequence(route: SlideRoute | undefined) {
  return isSlideSkipped(route) || isSlideSolutionHidden(route)
}

export function isSlidePrintHidden(route: SlideRoute | undefined) {
  const frontmatter = getSlideFrontmatter(route)
  return Boolean(frontmatter.hideprint || frontmatter.hidePrint)
}

export function isSlidePrintable(route: SlideRoute | undefined) {
  if (!route || isSlidePrintHidden(route))
    return false
  // A solution slide follows the export edition, whether or not it is also skipped.
  if (isSlideSolution(route))
    return isSolutionExport()
  // A skipped slide is left out; `print: true` keeps it as reference material in the PDFs.
  return !isSlideSkipped(route) || getSlideFrontmatter(route).print === true
}

export function getNavigableSlides(routes: SlideRoute[]) {
  return routes.filter(route => !isSlideOutOfSequence(route))
}

export function getPrintableSlideRange(routes: SlideRoute[], range: number[]) {
  return range.filter(no => isSlidePrintable(routes[no - 1]))
}

export function getNextNavigableSlide(routes: SlideRoute[], currentNo: number) {
  return routes.find(route => route.no > currentNo && !isSlideOutOfSequence(route))
}

export function getPrevNavigableSlide(routes: SlideRoute[], currentNo: number) {
  return routes.findLast(route => route.no < currentNo && !isSlideOutOfSequence(route))
}

export function getSlideSkipPatch(enabled: boolean): SlideStatusPatch {
  return {
    skip: enabled ? true : null,
  }
}

export function getSlidePrintHiddenPatch(enabled: boolean): SlideStatusPatch {
  return enabled
    ? { hideprint: true }
    : {
        hideprint: null,
        hidePrint: null,
      }
}

export function getSlideStatusPatch(flag: SlideStatusFlag, enabled: boolean): SlideStatusPatch {
  return flag === 'skip'
    ? getSlideSkipPatch(enabled)
    : getSlidePrintHiddenPatch(enabled)
}

export function canEditSlideStatus(route: SlideRoute | undefined) {
  return Boolean(__DEV__ && __SLIDEV_HAS_SERVER__ && (route as RouteWithSlideFrontmatter | undefined)?.meta?.slide)
}

function applyFrontmatterPatch(frontmatter: Record<string, any>, patch: SlideStatusPatch) {
  for (const [key, value] of Object.entries(patch)) {
    if (value == null)
      delete frontmatter[key]
    else
      frontmatter[key] = value
  }
}

function restoreFrontmatter(frontmatter: Record<string, any>, previous: Record<string, any>) {
  for (const key of Object.keys(frontmatter))
    delete frontmatter[key]
  Object.assign(frontmatter, previous)
}

export function useSlideStatusControls() {
  const updatingKeys = ref(new Set<string>())
  const canUpdate = computed(() => __DEV__ && __SLIDEV_HAS_SERVER__)

  function keyFor(route: SlideRoute, flag: SlideStatusFlag) {
    return `${route.no}:${flag}`
  }

  function isUpdating(route: SlideRoute | undefined, flag?: SlideStatusFlag) {
    if (!route)
      return false
    if (flag)
      return updatingKeys.value.has(keyFor(route, flag))
    return updatingKeys.value.has(keyFor(route, 'skip')) || updatingKeys.value.has(keyFor(route, 'print'))
  }

  function setUpdating(route: SlideRoute, flag: SlideStatusFlag, updating: boolean) {
    const next = new Set(updatingKeys.value)
    const key = keyFor(route, flag)
    if (updating)
      next.add(key)
    else
      next.delete(key)
    updatingKeys.value = next
  }

  async function setStatus(route: SlideRoute, flag: SlideStatusFlag, enabled: boolean) {
    if (!canEditSlideStatus(route))
      return

    const frontmatter = getSlideFrontmatter(route)
    const patch = getSlideStatusPatch(flag, enabled)
    const previous = { ...frontmatter }
    setUpdating(route, flag, true)
    applyFrontmatterPatch(frontmatter, patch)

    try {
      const response = await fetch(`/__slidev/slides/${route.no}.json`, {
        method: 'POST',
        headers: {
          'Accept': 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          frontmatter: patch,
        }),
      })
      if (!response.ok)
        throw new Error(await response.text())
    }
    catch (error) {
      restoreFrontmatter(frontmatter, previous)
      console.error('[Slidev] Failed to update slide status', error)
    }
    finally {
      setUpdating(route, flag, false)
    }
  }

  function setSkip(route: SlideRoute, enabled: boolean) {
    return setStatus(route, 'skip', enabled)
  }

  function setPrintHidden(route: SlideRoute, enabled: boolean) {
    return setStatus(route, 'print', enabled)
  }

  function toggleSkip(route: SlideRoute) {
    return setSkip(route, !isSlideSkipped(route))
  }

  function togglePrintHidden(route: SlideRoute) {
    return setPrintHidden(route, !isSlidePrintHidden(route))
  }

  function getContextMenuItems(route: SlideRoute): ContextMenuItem[] {
    if (!canEditSlideStatus(route))
      return []

    const skipped = isSlideSkipped(route)
    const printHidden = isSlidePrintHidden(route)
    return [
      {
        icon: skipped ? 'i-carbon:checkbox-checked' : 'i-carbon:checkbox',
        label: skipped ? 'Unskip slide' : 'Skip slide',
        action: () => toggleSkip(route),
        disabled: isUpdating(route, 'skip'),
      },
      {
        icon: printHidden ? 'i-carbon:checkbox-checked' : 'i-carbon:checkbox',
        label: printHidden ? 'Show in PDF' : 'Hide from PDF',
        action: () => togglePrintHidden(route),
        disabled: isUpdating(route, 'print'),
      },
    ]
  }

  return {
    canUpdate,
    getContextMenuItems,
    isUpdating,
    setPrintHidden,
    setSkip,
    togglePrintHidden,
    toggleSkip,
  }
}

export function useSlideStatusMenu(route: Ref<SlideRoute | undefined>) {
  const controls = useSlideStatusControls()
  const skip = computed({
    get: () => isSlideSkipped(route.value),
    set(value) {
      if (route.value)
        controls.setSkip(route.value, value)
    },
  })
  const printHidden = computed({
    get: () => isSlidePrintHidden(route.value),
    set(value) {
      if (route.value)
        controls.setPrintHidden(route.value, value)
    },
  })
  const disabled = computed(() => !route.value || !canEditSlideStatus(route.value) || controls.isUpdating(route.value))

  return {
    ...controls,
    disabled,
    printHidden,
    skip,
  }
}
