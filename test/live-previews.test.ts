import type { SlideRoute } from '@slidev/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, shallowRef } from 'vue'
import { useLiveSlidePreviews } from '../packages/client/composables/useLiveSlidePreviews'
import { selectPreviewCache } from '../packages/client/logic/preview-cache'

describe('live slide previews', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('bounds the cache and gives nearby slides priority over old slides', () => {
    expect(selectPreviewCache([8, 9, 8], [1, 8, 2, 3], 4)).toEqual([8, 9, 1, 2])
    expect(selectPreviewCache([1], [2], 0)).toEqual([])
  })

  function setup() {
    class Element {
      top = 0
      bottom = 600
      getBoundingClientRect() { return { top: this.top, bottom: this.bottom } }
    }
    const observers: any[] = []
    class Observer {
      constructor(public callback: (entries: any[]) => void) { observers.push(this) }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('HTMLElement', Element)
    vi.stubGlobal('IntersectionObserver', Observer)
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => cb())
    const loads: number[] = []
    const completions: Array<() => void> = []
    const slides = shallowRef(Array.from({ length: 1010 }, (_, idx) => ({
      no: idx + 1,
      load: () => {
        loads.push(idx)
        return new Promise(resolve => completions.push(() => resolve({ default: {} })))
      },
    })) as unknown as SlideRoute[])
    const scope = effectScope()
    const root = ref<HTMLElement | null>(null)
    const enabled = ref(true)
    const previews = scope.run(() => useLiveSlidePreviews(slides, root, enabled))!
    const elements = slides.value.map(() => new Element() as unknown as HTMLElement)
    elements.forEach((el, idx) => previews.register(idx, el))
    root.value = new Element() as unknown as HTMLElement
    const enter = (indices: number[], intersecting = true) => observers[0].callback(indices.map(idx => ({
      target: elements[idx],
      isIntersecting: intersecting,
      boundingClientRect: { top: 100, bottom: 200 },
    })))
    const flush = async () => {
      completions.splice(0).forEach(resolve => resolve())
      for (let i = 0; i < 10; i++)
        await nextTick()
    }
    return { scope, enabled, previews, loads, enter, flush, elements, observers }
  }

  it('loads only nearby slides with eight concurrent requests and retains them on reopening', async () => {
    const s = setup()
    await nextTick()
    expect(s.loads).toEqual([])
    const first = Array.from({ length: 12 }, (_, i) => i)
    s.enter(first)
    expect(s.loads).toEqual(first.slice(0, 8))
    await s.flush()
    expect(s.loads).toEqual(first)
    await s.flush()
    expect(s.previews.rendered.value.size).toBe(12)
    s.enabled.value = false
    await nextTick()
    s.enabled.value = true
    await nextTick()
    s.enter([0, 1, 2])
    expect(s.loads).toHaveLength(12)
    s.scope.stop()
  })

  it('drops obsolete queued work after a long jump and caps mounted slides', async () => {
    const s = setup()
    await nextTick()
    const left = Array.from({ length: 12 }, (_, i) => i)
    s.enter(left)
    s.enter(left, false)
    s.enter([900, 901, 902])
    await s.flush()
    expect(s.loads).toEqual([...left.slice(0, 8), 900, 901, 902])
    await s.flush()
    expect([...s.previews.rendered.value]).toEqual([900, 901, 902])
    s.enter([900, 901, 902], false)
    s.enter(Array.from({ length: 50 }, (_, i) => i + 100))
    for (let i = 0; i < 16; i++)
      await s.flush()
    expect(s.previews.rendered.value.size).toBe(40)
    expect(s.loads).toHaveLength(51)
    s.scope.stop()
  })

  it('does not mount late results after the overview is disposed', async () => {
    const s = setup()
    await nextTick()
    s.enter(Array.from({ length: 12 }, (_, i) => i))
    s.scope.stop()
    await s.flush()
    expect(s.previews.rendered.value.size).toBe(0)
    expect(s.loads).toHaveLength(8)
  })

  it('prioritizes new visible rows when earlier rows remain in the observer buffer', async () => {
    const s = setup()
    await nextTick()
    s.enter(Array.from({ length: 40 }, (_, i) => i))
    for (let i = 0; i < 15; i++)
      await s.flush()
    // These cards have scrolled above the viewport without leaving the 800px
    // buffer, so IntersectionObserver does not send another near-entry event.
    for (const el of s.elements.slice(0, 40))
      Object.assign(el, { top: -600, bottom: -400 })
    s.enter([40, 41, 42, 43, 44])
    await s.flush()
    await s.flush()
    expect(s.loads.slice(-5)).toEqual([40, 41, 42, 43, 44])
    expect([40, 41, 42, 43, 44].every(idx => s.previews.rendered.value.has(idx))).toBe(true)
    expect(s.previews.rendered.value.size).toBe(40)
    s.scope.stop()
  })

  it('prepares upcoming rows even on a display showing more than forty cards', async () => {
    const s = setup()
    await nextTick()
    const indices = Array.from({ length: 50 }, (_, i) => i)
    s.enter(Array.from({ length: 80 }, (_, i) => i))
    s.observers[1].callback(indices.map(idx => ({ target: s.elements[idx], isIntersecting: true })))
    for (let i = 0; i < 28; i++)
      await s.flush()
    expect(s.previews.rendered.value.size).toBe(80)
    s.scope.stop()
  })
})
