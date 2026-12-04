import type { SlideRoute } from '@slidev/types'
import { ref } from 'vue'
import { canEditSlideStatus, getSlideFrontmatter } from './slide-status'

/**
 * A review suggestion on a slide, written into its frontmatter by a reviewer and decided by the
 * trainer in the overview:
 *
 *   suggest:
 *     do: skip            # skip | prep | merge | core
 *     into: "Other slide" # prep, merge: the slide that takes the content
 *     why: "Not presented; same claim as …"
 *
 * `suggest: skip` is the short form. Accepting applies what can be applied at once: `skip`,
 * `prep` and `merge` set `skip: true`, `core` removes `optional`. For `prep` and `merge` the
 * suggestion stays with `state: accepted`, because the content still has to be moved by hand.
 * Rejecting removes the suggestion and changes nothing else.
 */
export type SlideSuggestAction = 'skip' | 'prep' | 'merge' | 'core'
export interface SlideSuggestion {
  do: SlideSuggestAction
  into?: string
  why?: string
  state?: 'accepted'
}

const ACTIONS: SlideSuggestAction[] = ['skip', 'prep', 'merge', 'core']

export function getSlideSuggestion(route: SlideRoute | undefined): SlideSuggestion | undefined {
  const raw = getSlideFrontmatter(route).suggest
  if (!raw)
    return undefined
  const value: SlideSuggestion = typeof raw === 'string' ? { do: raw as SlideSuggestAction } : raw
  return ACTIONS.includes(value.do) ? value : undefined
}

/** A suggestion the trainer has not decided yet. */
export function hasOpenSuggestion(route: SlideRoute | undefined) {
  const suggestion = getSlideSuggestion(route)
  return Boolean(suggestion && suggestion.state !== 'accepted')
}

/** Accepted, but the content still has to be moved to the prep entry or the other slide. */
export function hasPendingSuggestion(route: SlideRoute | undefined) {
  return getSlideSuggestion(route)?.state === 'accepted'
}

export function describeSuggestion(suggestion: SlideSuggestion) {
  switch (suggestion.do) {
    case 'skip': return 'Skip'
    case 'prep': return suggestion.into ? `Skip, content to prep of “${suggestion.into}”` : 'Skip, content to prep'
    case 'merge': return suggestion.into ? `Merge into “${suggestion.into}”` : 'Merge'
    case 'core': return 'Not optional'
  }
}

function acceptPatch(suggestion: SlideSuggestion): Record<string, any> {
  switch (suggestion.do) {
    case 'skip': return { skip: true, suggest: null }
    case 'core': return { optional: null, suggest: null }
    default: return { skip: true, suggest: { ...suggestion, state: 'accepted' } }
  }
}

export function useSlideSuggestions() {
  const busy = ref(new Set<number>())

  async function patch(route: SlideRoute, change: Record<string, any>) {
    if (!canEditSlideStatus(route) || busy.value.has(route.no))
      return
    const frontmatter = getSlideFrontmatter(route)
    const previous = { ...frontmatter }
    busy.value = new Set(busy.value).add(route.no)
    for (const [key, value] of Object.entries(change)) {
      if (value == null)
        delete frontmatter[key]
      else
        frontmatter[key] = value
    }
    try {
      const response = await fetch(`/__slidev/slides/${route.no}.json`, {
        method: 'POST',
        headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
        // The frontmatter object above is already patched: no hot update, so the open previews
        // of the same file are not rendered again
        body: JSON.stringify({ frontmatter: change, skipHmr: true }),
      })
      if (!response.ok)
        throw new Error(await response.text())
    }
    catch (error) {
      for (const key of Object.keys(frontmatter))
        delete frontmatter[key]
      Object.assign(frontmatter, previous)
      console.error('[Slidev] Failed to update the suggestion', error)
    }
    finally {
      const next = new Set(busy.value)
      next.delete(route.no)
      busy.value = next
    }
  }

  function accept(route: SlideRoute) {
    const suggestion = getSlideSuggestion(route)
    return suggestion ? patch(route, acceptPatch(suggestion)) : undefined
  }

  function reject(route: SlideRoute) {
    return patch(route, { suggest: null })
  }

  return { accept, busy, reject }
}
