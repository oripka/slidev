import type { ResolvedFontOptions, SlideInfo, SlideRoute } from '@slidev/types'
import { relative, resolve } from 'node:path'
import { slash } from '@antfu/utils'
import MarkdownExit from 'markdown-exit'
import { describe, expect, it, vi } from 'vitest'
import YAML from 'yaml'
import { getNavigableSlides, getNextNavigableSlide, getPrevNavigableSlide, getPrintableSlideRange, getSlidePrintHiddenPatch, getSlideSkipPatch } from '../packages/client/logic/slide-status'
import { parseAspectRatio, parseRangeString } from '../packages/parser/src'
import { getRoots } from '../packages/slidev/node/resolver'
import { generateCoollabsFontsUrl, generateGoogleFontsUrl, stringifyMarkdownTokens, updateFrontmatterPatch } from '../packages/slidev/node/utils'

describe('utils', () => {
  it('page-range', () => {
    expect(parseRangeString(5)).toEqual([1, 2, 3, 4, 5])
    expect(parseRangeString(5, 'all')).toEqual([1, 2, 3, 4, 5])
    expect(parseRangeString(2, '*')).toEqual([1, 2])
    expect(parseRangeString(5, '1')).toEqual([1])
    expect(parseRangeString(10, '1,2-3,5')).toEqual([1, 2, 3, 5])
    expect(parseRangeString(10, '1;2-3;5')).toEqual([1, 2, 3, 5])
    expect(parseRangeString(10, '6-')).toEqual([6, 7, 8, 9, 10])
  })

  it('slide status helpers', () => {
    const route = (no: number, frontmatter: Record<string, unknown> = {}) => ({
      no,
      meta: {
        slide: {
          frontmatter,
        },
      },
    }) as unknown as SlideRoute
    const routes = [
      route(1),
      route(2, { skip: true }),
      route(3, { hideprint: true }),
      route(4, { hidePrint: true }),
      route(5),
    ]

    expect(getNavigableSlides(routes).map(route => route.no)).toEqual([1, 3, 4, 5])
    expect(getNextNavigableSlide(routes, 1)?.no).toBe(3)
    expect(getPrevNavigableSlide(routes, 5)?.no).toBe(4)
    expect(getPrintableSlideRange(routes, [1, 2, 3, 4, 5])).toEqual([1, 5])

    expect(getNavigableSlides([
      route(1, { skip: null }),
      route(2, { skip: false }),
    ]).map(route => route.no)).toEqual([1, 2])
    expect(getPrintableSlideRange([
      route(1, { hideprint: null, hidePrint: null }),
      route(2, { hideprint: false, hidePrint: false }),
    ], [1, 2])).toEqual([1, 2])
  })

  it('solution slides', () => {
    const route = (no: number, frontmatter: Record<string, unknown> = {}) => ({
      no,
      meta: { slide: { frontmatter } },
    }) as unknown as SlideRoute
    const routes = [route(1), route(2, { solution: true }), route(3)]

    // Presenting passes over the solution; participant exports leave it out.
    expect(getNavigableSlides(routes).map(route => route.no)).toEqual([1, 3])
    expect(getNextNavigableSlide(routes, 1)?.no).toBe(3)
    expect(getPrevNavigableSlide(routes, 3)?.no).toBe(1)
    expect(getPrintableSlideRange(routes, [1, 2, 3])).toEqual([1, 3])

    vi.stubEnv('VITE_EXPORT_SOLUTIONS', 'true')
    expect(getPrintableSlideRange(routes, [1, 2, 3])).toEqual([1, 2, 3])
    expect(getPrintableSlideRange([route(1, { solution: true, hideprint: true })], [1])).toEqual([])
    vi.unstubAllEnvs()

    // A debrief is presented in sequence but printed only for the trainer.
    const debrief = [route(1), route(2, { solution: 'debrief' }), route(3)]
    expect(getNavigableSlides(debrief).map(route => route.no)).toEqual([1, 2, 3])
    expect(getPrintableSlideRange(debrief, [1, 2, 3])).toEqual([1, 3])
    vi.stubEnv('VITE_EXPORT_SOLUTIONS', '1')
    expect(getPrintableSlideRange(debrief, [1, 2, 3])).toEqual([1, 2, 3])
    vi.unstubAllEnvs()

    // A skipped slide prints only when it asks to stay in the PDFs.
    const skipped = [route(1, { skip: true }), route(2, { skip: true, print: true }), route(3, { skip: true, print: true, hideprint: true })]
    expect(getNavigableSlides(skipped)).toEqual([])
    expect(getPrintableSlideRange(skipped, [1, 2, 3])).toEqual([2])
  })

  it('slide status patches', () => {
    expect(getSlideSkipPatch(true)).toEqual({ skip: true })
    expect(getSlideSkipPatch(false)).toEqual({ skip: null })
    expect(getSlidePrintHiddenPatch(true)).toEqual({ hideprint: true })
    expect(getSlidePrintHiddenPatch(false)).toEqual({
      hidePrint: null,
      hideprint: null,
    })
  })

  it('aspect-ratio', () => {
    expect(parseAspectRatio(1)).toEqual(1)
    expect(parseAspectRatio('16/9')).toEqual(16 / 9)
    expect(parseAspectRatio('16 / 9 ')).toEqual(16 / 9)
    expect(parseAspectRatio('3:4')).toEqual(3 / 4)
    expect(parseAspectRatio('1x1')).toEqual(1)
    expect(parseAspectRatio('1')).toEqual(1)

    expect(() => parseAspectRatio('hello')).toThrow()
    expect(() => parseAspectRatio('1/0')).toThrow()
  })

  it('stringify-markdown-tokens', () => {
    const md = MarkdownExit({ html: true })
    const stringify = (src: string) => stringifyMarkdownTokens(md.parseInline(src, {}))

    expect(stringify('<span style="color:red">Composable</span> Vue')).toBe('Composable Vue')
    expect(stringify('<b>Whatever</b>')).toBe('Whatever')
    expect(stringify('Talk about `<details/>`')).toBe('Talk about <details/>')
    expect(stringify('What is Readonly\\<T\\> in TypeScript')).toBe('What is Readonly<T> in TypeScript')
    expect(stringify('Welcome to<br />*Slidev*')).toBe('Welcome to Slidev')
  })

  it('google-fonts', () => {
    expect(
      generateGoogleFontsUrl({
        webfonts: ['Fira Code', 'PT Serif'],
        weights: ['200', '400', '600'],
        provider: 'google',
      } as ResolvedFontOptions),
    ).toMatchSnapshot()

    expect(
      generateGoogleFontsUrl({
        webfonts: ['Fira Code', 'PT Serif'],
        weights: ['200', '400', '600'],
        italic: true,
        provider: 'google',
      } as ResolvedFontOptions),
    ).toMatchSnapshot()
  })

  it('coollabs-fonts', () => {
    expect(
      generateCoollabsFontsUrl({
        webfonts: ['Fira Code', 'PT Serif'],
        weights: ['200', '400', '600'],
        provider: 'google',
      } as ResolvedFontOptions),
    ).toMatchSnapshot()

    expect(
      generateCoollabsFontsUrl({
        webfonts: ['Fira Code', 'PT Serif'],
        weights: ['200', '400', '600'],
        italic: true,
        provider: 'google',
      } as ResolvedFontOptions),
    ).toMatchSnapshot()
  })

  it('roots', async () => {
    const { cliRoot, clientRoot, userRoot, userWorkspaceRoot } = await getRoots(resolve('slides.md'))
    const expectRelative = (v: string) => expect(slash(relative(__dirname, v)))
    expectRelative(cliRoot).toMatchInlineSnapshot(`"../packages/slidev"`)
    expectRelative(clientRoot).toMatchInlineSnapshot(`"../packages/client"`)
    expectRelative(userRoot).toMatchInlineSnapshot(`".."`)
    expectRelative(userWorkspaceRoot).toMatchInlineSnapshot(`".."`)
  })

  it('update frontmatter patch', async () => {
    const dragPos = {
      foo: '1,2,3,4',
    }
    function createFakeSource(yaml: string) {
      const doc = YAML.parseDocument(yaml)
      return {
        frontmatter: {},
        source: {
          frontmatter: doc.toJSON() || {},
          frontmatterRaw: yaml,
          frontmatterDoc: doc,
        },
      } as SlideInfo
    }
    function expectFrontmatter(slide: SlideInfo) {
      return expect(slide.source.frontmatterDoc?.toString())
    }

    const slide1 = createFakeSource(``)
    updateFrontmatterPatch(slide1.source, { dragPos })
    expectFrontmatter(slide1).toMatchInlineSnapshot(`
      "dragPos:
        foo: 1,2,3,4
      "
    `)

    const slide2 = createFakeSource(`
      # comment
      title: Hello  # another comment
      dragPos:
        bar: 5,6,7,8
    `)
    updateFrontmatterPatch(slide2.source, { dragPos })
    expectFrontmatter(slide2).toMatchInlineSnapshot(`
      "# comment
      title: Hello # another comment
      dragPos:
        foo: 1,2,3,4
      "
    `)

    // remove a field
    const slide3 = createFakeSource(`
      # comment
      title: Hello  # another comment
      dragPos:
        bar: 5,6,7,8
    `)
    updateFrontmatterPatch(slide3.source, { title: null })
    expectFrontmatter(slide3).toMatchInlineSnapshot(`
      "dragPos:
        bar: 5,6,7,8
      "
    `)
  })
})
