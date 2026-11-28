import { describe, expect, it, vi } from 'vitest'
import { reactive, shallowRef } from 'vue'

const routes = shallowRef<any[]>([])

vi.mock('#slidev/slides', () => ({ slides: routes }))

function deck(aliases: Record<number, unknown>, count = 6) {
  return Array.from({ length: count }, (_, idx) => ({
    no: idx + 1,
    meta: { slide: { frontmatter: reactive(idx + 1 in aliases ? { routeAlias: aliases[idx + 1] } : {}) } },
  }))
}

// The lookup it replaces: the first slide whose number or alias matches
function linear(no: number | string) {
  return routes.value.find(s => s.no === +no || s.meta.slide?.frontmatter.routeAlias === no)
}

describe('getSlide', async () => {
  const { getSlide } = await import('../packages/client/logic/slides')

  it('finds slides by number and alias like a linear search', () => {
    routes.value = deck({ 2: 'intro', 4: '6', 5: 'intro', 6: 3 })
    for (const key of [1, '1', 6, '6', 3, '3', 'intro', 'missing', 0, '0', 7, '', '1.5', 1.5, '1e1', -1])
      expect(getSlide(key), String(key)).toBe(linear(key))
  })

  it('follows alias edits and a new slide list', () => {
    routes.value = deck({ 2: 'intro' })
    expect(getSlide('intro')?.no).toBe(2)
    routes.value[2].meta.slide.frontmatter.routeAlias = 'intro'
    routes.value[1].meta.slide.frontmatter.routeAlias = undefined
    expect(getSlide('intro')?.no).toBe(3)
    routes.value = deck({ 1: 'intro' }, 2)
    expect(getSlide('intro')?.no).toBe(1)
    expect(getSlide(3)).toBeUndefined()
  })
})
