import type { ContextMenuItem, SlideRoute } from '@slidev/types'
import type { Ref } from 'vue'
import { computed, ref } from 'vue'
import { isSlideSessionSkipped } from './prep-session'

/** `print` hides a slide from the PDFs (`hideprint`), `keepPrint` keeps a skipped one in them (`print: true`). */
export type SlideStatusFlag = 'skip' | 'solution' | 'debrief' | 'keepPrint' | 'print' | 'finalStep'
export type SlideStatusPatch = Record<string, boolean | 'debrief' | null>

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

/**
 * `review: easy | medium | hard` (or `true`) marks a question that checks the slide before it
 * (or the slide named by `after: "title"`). It is outside the presented sequence and the PDFs;
 * the review run of the next course day collects the questions whose slide was shown
 * (`logic/review.ts`).
 */
export function isSlideReview(route: SlideRoute | undefined) {
  return Boolean(getSlideFrontmatter(route).review)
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

/**
 * Skipped slides and solution slides are not part of the presented sequence. Neither are the
 * slides the delivery level of the preparation mode leaves out for this session; that choice
 * lives in the browser and never reaches the PDFs (`isSlidePrintable` does not ask here).
 */
export function isSlideOutOfSequence(route: SlideRoute | undefined) {
  return isSlideSkipped(route) || isSlideSolutionHidden(route) || isSlideReview(route) || isSlideSessionSkipped(route?.no)
}

export function isSlidePrintHidden(route: SlideRoute | undefined) {
  const frontmatter = getSlideFrontmatter(route)
  return Boolean(frontmatter.hideprint || frontmatter.hidePrint)
}

/**
 * `story: participant | trainer | invented | public` says whose case a scenario slide tells:
 * one a participant told in a course, the trainer's own, one made up for the discussion, or a
 * published case. The overview filters by it.
 */
export function getSlideStory(route: SlideRoute | undefined): string | undefined {
  const story = getSlideFrontmatter(route).story
  return story ? String(story) : undefined
}

/** A story a participant told in a course: printed only in the trainer editions, like a solution. */
export function isParticipantStory(route: SlideRoute | undefined) {
  return getSlideStory(route) === 'participant'
}

export function isSlidePrintable(route: SlideRoute | undefined) {
  if (!route || isSlidePrintHidden(route))
    return false
  // A participant's story never reaches a participant PDF, whatever else the slide is marked.
  if (isParticipantStory(route))
    return isSolutionExport() && (!isSlideSkipped(route) || isSlideSolution(route) || getSlideFrontmatter(route).print === true)
  // A solution slide follows the export edition, whether or not it is also skipped.
  if (isSlideSolution(route))
    return isSolutionExport()
  // A review question is asked in the room; `print: true` puts it into the PDFs as well.
  if (isSlideReview(route))
    return getSlideFrontmatter(route).print === true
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

/**
 * The slide a step forward leads to. From a slide of the presented sequence it passes over
 * skipped slides and hidden solutions. From one of those it is simply the following slide:
 * once a run of hidden slides has been entered it is walked through, and the first regular
 * slide ends that.
 */
export function getNextSlideInWalk(routes: SlideRoute[], currentNo: number) {
  return isSlideOutOfSequence(routes.find(route => route.no === currentNo))
    ? routes.find(route => route.no > currentNo)
    : getNextNavigableSlide(routes, currentNo)
}

/** The slide a step back leads to, see `getNextSlideInWalk`. */
export function getPrevSlideInWalk(routes: SlideRoute[], currentNo: number) {
  return isSlideOutOfSequence(routes.find(route => route.no === currentNo))
    ? routes.findLast(route => route.no < currentNo)
    : getPrevNavigableSlide(routes, currentNo)
}

/**
 * The `count` slides after slide `afterNo`: by default the presented sequence (skipped slides
 * and hidden solutions left out), with `includeHidden` every following slide.
 */
export function getUpcomingSlides(routes: SlideRoute[], afterNo: number, count: number, includeHidden = false) {
  const list: SlideRoute[] = []
  let no = afterNo
  while (list.length < count) {
    const next = includeHidden
      ? routes.find(route => route.no > no)
      : getNextNavigableSlide(routes, no)
    if (!next)
      break
    list.push(next)
    no = next.no
  }
  return list
}

/** The skipped slides and hidden solutions that directly follow a slide. */
export function getHiddenSlidesAfter(routes: SlideRoute[], currentNo: number) {
  const hidden: SlideRoute[] = []
  for (const route of routes) {
    if (route.no <= currentNo)
      continue
    if (!isSlideOutOfSequence(route))
      break
    hidden.push(route)
  }
  return hidden
}

/** "1 solution · 2 skipped" for a list of slides outside the presented sequence. */
export function describeHiddenSlides(routes: SlideRoute[]) {
  const solutions = routes.filter(isSlideSolutionHidden).length
  const reviews = routes.filter(route => isSlideReview(route) && !isSlideSolutionHidden(route)).length
  const skipped = routes.length - solutions - reviews
  return [
    solutions && `${solutions} ${solutions === 1 ? 'solution' : 'solutions'}`,
    reviews && `${reviews} review`,
    skipped && `${skipped} skipped`,
  ].filter(Boolean).join(' · ')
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

export interface SlideStatusOption {
  flag: SlideStatusFlag
  /** Names the state the checkbox stands for, so it reads the same checked and unchecked */
  label: string
  /** Options of one group stand together in a menu */
  group: 'sequence' | 'pdf'
  isEnabled: (route: SlideRoute | undefined) => boolean
  getPatch: (enabled: boolean) => SlideStatusPatch
  /** Left out of the menus where it would change nothing */
  isAvailable?: (route: SlideRoute | undefined) => boolean
}

/** Everything a slide's frontmatter says about being presented and printed, in menu order. */
export const slideStatusOptions: SlideStatusOption[] = [
  {
    flag: 'skip',
    label: 'Skip slide',
    group: 'sequence',
    isEnabled: isSlideSkipped,
    getPatch: getSlideSkipPatch,
  },
  {
    flag: 'solution',
    label: 'Solution slide',
    group: 'sequence',
    isEnabled: isSlideSolutionHidden,
    getPatch: enabled => ({ solution: enabled ? true : null }),
  },
  {
    flag: 'debrief',
    label: 'Debrief slide',
    group: 'sequence',
    isEnabled: route => getSlideFrontmatter(route).solution === 'debrief',
    getPatch: enabled => ({ solution: enabled ? 'debrief' : null }),
  },
  {
    flag: 'keepPrint',
    label: 'Keep in PDF',
    group: 'pdf',
    isEnabled: route => getSlideFrontmatter(route).print === true,
    getPatch: enabled => ({ print: enabled ? true : null }),
    // Only a skipped slide is left out of the PDFs; a solution follows the export edition
    isAvailable: route => isSlideSkipped(route) && !isSlideSolution(route),
  },
  {
    flag: 'print',
    label: 'Hide from PDF',
    group: 'pdf',
    isEnabled: isSlidePrintHidden,
    getPatch: getSlidePrintHiddenPatch,
  },
  {
    flag: 'finalStep',
    // Short enough for the title column of the settings menu
    label: 'Final step in PDF',
    group: 'pdf',
    isEnabled: route => getSlideFrontmatter(route).printClicks === false,
    getPatch: enabled => ({ printClicks: enabled ? false : null }),
  },
]

function getSlideStatusOption(flag: SlideStatusFlag) {
  return slideStatusOptions.find(option => option.flag === flag)!
}

export function getSlideStatusPatch(flag: SlideStatusFlag, enabled: boolean): SlideStatusPatch {
  return getSlideStatusOption(flag).getPatch(enabled)
}

export function getAvailableSlideStatusOptions(route: SlideRoute | undefined) {
  return slideStatusOptions.filter(option => option.isAvailable?.(route) ?? true)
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
    return slideStatusOptions.some(option => updatingKeys.value.has(keyFor(route, option.flag)))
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

  function toggleStatus(route: SlideRoute, flag: SlideStatusFlag) {
    return setStatus(route, flag, !getSlideStatusOption(flag).isEnabled(route))
  }

  function getContextMenuItems(route: SlideRoute): ContextMenuItem[] {
    if (!canEditSlideStatus(route))
      return []

    const items: ContextMenuItem[] = []
    let group: SlideStatusOption['group'] | undefined
    for (const option of getAvailableSlideStatusOptions(route)) {
      if (group && group !== option.group)
        items.push('separator')
      group = option.group
      items.push({
        checked: option.isEnabled(route),
        label: option.label,
        action: () => toggleStatus(route, option.flag),
        disabled: isUpdating(route, option.flag),
      })
    }
    return items
  }

  return {
    canUpdate,
    getContextMenuItems,
    isUpdating,
    setPrintHidden,
    setSkip,
    setStatus,
    togglePrintHidden,
    toggleSkip,
    toggleStatus,
  }
}

export function useSlideStatusMenu(route: Ref<SlideRoute | undefined>) {
  const controls = useSlideStatusControls()
  const disabled = computed(() => !route.value || !canEditSlideStatus(route.value))
  const options = computed(() => getAvailableSlideStatusOptions(route.value).map(option => ({
    flag: option.flag,
    label: option.label,
    enabled: option.isEnabled(route.value),
    disabled: disabled.value || controls.isUpdating(route.value, option.flag),
  })))

  function set(flag: SlideStatusFlag, enabled: boolean) {
    if (route.value)
      controls.setStatus(route.value, flag, enabled)
  }

  return {
    ...controls,
    disabled,
    options,
    set,
  }
}
