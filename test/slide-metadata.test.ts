import type { ResolvedSlidevOptions, SlideInfo } from '@slidev/types'
import { describe, expect, it } from 'vitest'
import { createSlideMetadata, updateSlideMetadata } from '../packages/client/logic/slide-metadata'
import { templateSlides } from '../packages/slidev/node/virtual/slides'
import { createSlidesLoader } from '../packages/slidev/node/vite/loaders'

const slide = {
  title: 'Example',
  raw: 'RAW_SOURCE',
  content: 'COMPILED_CONTENT',
  note: 'Speaker note',
  frontmatter: { skip: true, layout: 'default' },
  source: { filepath: '/tmp/example.md', start: 1 },
} as unknown as SlideInfo

describe('compact startup metadata', () => {
  it('updates existing frontmatter references and notes without replacing the route', () => {
    const meta = createSlideMetadata(slide)
    const frontmatter = meta.slide.frontmatter
    updateSlideMetadata(meta, { ...slide, note: 'Updated note', frontmatter: { layout: 'center' } })
    expect(meta.slide.frontmatter).toBe(frontmatter)
    expect(frontmatter.skip).toBeUndefined()
    expect(meta.layout).toBe('center')
    expect(meta.slide.note).toBe('Updated note')
  })

  it('replaces per-slide eager imports with one development index', async () => {
    const options = {
      data: { slides: Array.from({ length: 1010 }).fill(slide) },
      utils: { getLayouts: async () => ({ error: '/error.vue' }) },
      mode: 'dev',
    } as unknown as ResolvedSlidevOptions
    const generate = templateSlides.getContent.bind({} as any)
    const dev = await generate(options)
    expect(dev).toContain('import { metas } from \'/@slidev/metadata\'')
    expect(dev).not.toContain('/frontmatter')
    expect(dev).toContain('() => import(\'/@slidev/slides/1010/md\')')
    expect(dev).toContain('meta: metas[idx]')
    // One loader for all slides instead of one block of code per slide
    expect(dev.match(/defineAsyncComponent\(/g)).toHaveLength(1)
    const build = await generate({ ...options, mode: 'build' })
    expect(build).toContain('/1010/frontmatter')
    expect(build).not.toContain('/@slidev/metadata')
  })

  it('omits source bodies and notes at startup, serves notes separately and lazily hydrates loaded slides', async () => {
    const options = {
      mode: 'dev',
      withoutNotes: false,
      data: { slides: [slide], features: {}, headmatter: { defaults: { preload: true } } },
      utils: {},
    } as unknown as ResolvedSlidevOptions
    const plugin = createSlidesLoader(options, {})
    const load = plugin.load as (id: string) => Promise<any>
    const { code: metadata } = await load('/@slidev/metadata')
    expect(metadata).not.toContain('RAW_SOURCE')
    expect(metadata).not.toContain('COMPILED_CONTENT')
    expect(metadata).not.toContain('Speaker note')
    expect(metadata).toContain('"preload":true')
    const { code: notes } = await load('/@slidev/notes')
    expect(notes).toContain('Speaker note')
    expect(notes).not.toContain('RAW_SOURCE')
    const individual = await load('/tmp/example.md__slidev_1.frontmatter')
    expect(individual.code).toContain('RAW_SOURCE')
    expect(individual.code).toContain('updateSlideMetadata(meta,')
  })
})
