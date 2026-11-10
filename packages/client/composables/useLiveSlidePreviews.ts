import type { SlideRoute } from '@slidev/types'
import type { Ref } from 'vue'
import { nextTick, onScopeDispose, shallowRef, watch } from 'vue'
import { selectPreviewCache } from '../logic/preview-cache'

// Cache real mounted slides, not screenshots. A single pair of observers serves
// the whole overview. Module loads run in parallel; the loaded slides are then
// mounted in batches, one batch per frame, so a fast scroll does not turn into
// one reactive update and one layout pass per slide.
const MAX_LOADS = 8
const MIN_BATCH = 2
const MAX_BATCH = 16

export function useLiveSlidePreviews(
  slides: Ref<SlideRoute[]>,
  root: Ref<HTMLElement | null>,
  enabled: Ref<boolean>,
) {
  const rendered = shallowRef(new Set<number>())
  const visible = shallowRef(new Set<number>())
  const elements = new Map<number, HTMLElement>()
  const indices = new WeakMap<Element, number>()
  const nearby = new Set<number>()
  const pending = new Set<number>()
  // Loaded and waiting for the next frame to be mounted
  const ready = new Set<number>()
  let batch = 6
  let frame = 0
  let recent: number[] = []
  let observer: IntersectionObserver | undefined
  let visibleObserver: IntersectionObserver | undefined
  let disposed = false
  let generation = 0

  function cacheLimit() {
    // Reserve another screen of prepared slides on large displays as well.
    // A fixed forty-card budget can otherwise be exhausted by visible rows.
    return Math.max(40, visible.value.size * 2)
  }

  function wanted() {
    const bounds = root.value?.getBoundingClientRect()
    if (!bounds)
      return []
    // IntersectionObserver only reports threshold crossings. A distance saved
    // when a card entered the buffer becomes stale as the viewport moves.
    // Measure only the small nearby set, never the whole deck.
    return [...nearby.keys()].map((idx) => {
      const rect = elements.get(idx)!.getBoundingClientRect()
      return { idx, distance: Math.max(bounds.top - rect.bottom, rect.top - bounds.bottom, 0) }
    }).sort((a, b) => Number(visible.value.has(b.idx)) - Number(visible.value.has(a.idx)) || a.distance - b.distance).map(({ idx }) => idx).slice(0, cacheLimit())
  }

  function flush() {
    frame = 0
    if (disposed || !enabled.value) {
      ready.clear()
      return
    }
    const take: number[] = []
    for (const idx of ready) {
      ready.delete(idx)
      if (nearby.has(idx) && !rendered.value.has(idx))
        take.push(idx)
      if (take.length >= batch)
        break
    }
    if (take.length) {
      const start = performance.now()
      recent = selectPreviewCache(take, recent, cacheLimit())
      const keep = new Set(selectPreviewCache(wanted(), recent, cacheLimit()))
      rendered.value = new Set([...rendered.value, ...take].filter(i => keep.has(i)))
      // Adapt the batch to what this machine mounts within a frame or two.
      void nextTick(() => {
        const cost = performance.now() - start
        if (cost > 24)
          batch = Math.max(MIN_BATCH, Math.floor(batch / 2))
        else if (cost < 10)
          batch = Math.min(MAX_BATCH, batch + 2)
      })
    }
    if (ready.size)
      schedule()
    pump()
  }

  function schedule() {
    if (!frame)
      frame = requestAnimationFrame(flush)
  }

  function pump() {
    if (disposed || !enabled.value)
      return
    const candidates = wanted()
    for (const idx of candidates) {
      if (pending.size >= MAX_LOADS)
        break
      if (rendered.value.has(idx) || pending.has(idx) || ready.has(idx))
        continue
      const route = slides.value[idx]
      if (!route)
        continue
      const version = generation
      let loaded = false
      pending.add(idx)
      void route.load().then(() => {
        if (disposed || version !== generation || !enabled.value || !nearby.has(idx))
          return
        loaded = true
        ready.add(idx)
        schedule()
      }).catch(error => console.error('Failed to prepare overview slide', idx + 1, error)).finally(() => {
        pending.delete(idx)
        // A failed load should retry on the next visibility change, not spin.
        if (loaded || !nearby.has(idx) || version !== generation)
          pump()
      })
    }
  }

  function register(idx: number, el: Element | null) {
    const old = elements.get(idx)
    if (old === el)
      return
    if (old) {
      observer?.unobserve(old)
      visibleObserver?.unobserve(old)
      elements.delete(idx)
      nearby.delete(idx)
    }
    if (el instanceof HTMLElement) {
      elements.set(idx, el)
      indices.set(el, idx)
      observer?.observe(el)
      visibleObserver?.observe(el)
    }
  }

  watch([root, enabled], ([container, active]) => {
    observer?.disconnect()
    visibleObserver?.disconnect()
    nearby.clear()
    visible.value = new Set()
    if (!container || !active)
      return
    observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const idx = indices.get(entry.target)!
        if (entry.isIntersecting) {
          nearby.add(idx)
          if (rendered.value.has(idx))
            recent = selectPreviewCache([idx], recent, cacheLimit())
        }
        else {
          nearby.delete(idx)
        }
      }
      pump()
    }, { root: container, rootMargin: '800px 0px' })
    visibleObserver = new IntersectionObserver((entries) => {
      const next = new Set(visible.value)
      for (const entry of entries) {
        const idx = indices.get(entry.target)!
        if (entry.isIntersecting) {
          next.add(idx)
          nearby.add(idx)
        }
        else {
          next.delete(idx)
        }
      }
      visible.value = next
      pump()
    }, { root: container })
    for (const el of elements.values()) {
      observer.observe(el)
      visibleObserver.observe(el)
    }
  }, { flush: 'post' })

  watch(slides, () => {
    generation++
    rendered.value = new Set()
    ready.clear()
    recent = []
    pump()
  })

  onScopeDispose(() => {
    disposed = true
    if (frame)
      cancelAnimationFrame(frame)
    observer?.disconnect()
    visibleObserver?.disconnect()
  })

  return { register, rendered, visible }
}
