import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createGenerator } from '@unocss/core'
import { describe, expect, it, vi } from 'vitest'
import { fingerprintConfig, readRejectedTokens, recordUse, reuseGeneratedCss, seedRejectedTokens, selectCachedUtilities, writeRejectedTokens } from '../packages/slidev/node/vite/unocss'

function createContext() {
  const tokens = new Set(['a', 'b'])
  const reloads: (() => void)[] = []
  // Like the generator: the safelist joins the tokens at the start of a run
  const generate = vi.fn(async (input: Set<string> | string[], _options?: object) => {
    if (input instanceof Set)
      input.add('safe')
    return { matched: new Set(input) }
  })
  const ctx = {
    tokens,
    uno: { generate },
    onReload: (fn: () => void) => reloads.push(fn),
  }
  reuseGeneratedCss(ctx as any)
  return { ctx, tokens, generate, reload: () => reloads.forEach(fn => fn()) }
}

describe('unocss dev: generated css', () => {
  it('generates once while no token joins', async () => {
    const { ctx, tokens, generate } = createContext()
    const first = await ctx.uno.generate(tokens)
    expect(await ctx.uno.generate(tokens)).toBe(first)
    expect(generate).toHaveBeenCalledTimes(1)

    tokens.add('c')
    const second = await ctx.uno.generate(tokens)
    expect(second).not.toBe(first)
    expect(second.matched.has('c')).toBe(true)
    expect(await ctx.uno.generate(tokens)).toBe(second)
    expect(generate).toHaveBeenCalledTimes(2)
  })

  it('keeps the sheet while new tokens match nothing', async () => {
    const { ctx, tokens, generate, reload } = createContext()
    // Words starting with "prose" are no utilities
    generate.mockImplementation(async (input: Set<string> | string[]) => {
      if (input instanceof Set)
        input.add('safe')
      return { matched: new Set([...input].filter(token => !token.startsWith('prose'))) }
    })
    const first = await ctx.uno.generate(tokens)
    tokens.add('prose1')
    expect(await ctx.uno.generate(tokens)).toBe(first)
    tokens.add('prose2')
    expect(await ctx.uno.generate(tokens)).toBe(first)
    expect(generate).toHaveBeenCalledTimes(3)

    tokens.add('c')
    const second = await ctx.uno.generate(tokens)
    expect(second).not.toBe(first)
    expect(second.matched.has('c')).toBe(true)

    // Not across a config reload
    reload()
    expect(await ctx.uno.generate(tokens)).not.toBe(second)
  })

  it('shares a run that is still in flight', async () => {
    const { ctx, tokens, generate } = createContext()
    const [a, b] = await Promise.all([ctx.uno.generate(tokens), ctx.uno.generate(tokens)])
    expect(a).toBe(b)
    expect(generate).toHaveBeenCalledTimes(1)
  })

  it('keeps results apart by options and leaves other inputs alone', async () => {
    const { ctx, tokens, generate } = createContext()
    await ctx.uno.generate(tokens)
    await ctx.uno.generate(tokens, { preflights: false })
    await ctx.uno.generate(tokens, { preflights: false })
    expect(generate).toHaveBeenCalledTimes(2)

    await ctx.uno.generate(['x'])
    await ctx.uno.generate(['x'])
    expect(generate).toHaveBeenCalledTimes(4)
  })

  it('generates again after a config reload and after a failed run', async () => {
    const { ctx, tokens, generate, reload } = createContext()
    await ctx.uno.generate(tokens)
    reload()
    await ctx.uno.generate(tokens)
    expect(generate).toHaveBeenCalledTimes(2)

    reload()
    generate.mockRejectedValueOnce(new Error('failed'))
    await expect(ctx.uno.generate(tokens)).rejects.toThrow('failed')
    await ctx.uno.generate(tokens)
    expect(generate).toHaveBeenCalledTimes(4)
  })
})

describe('unocss dev: token caches', () => {
  function createConfig() {
    const theme = { colors: { primary: '#123' } }
    const config: Record<string, unknown> = {
      rulesDynamic: [[/^m-(\d+)$/, ([, d]: string[]) => ({ margin: `${d}px` })]],
      shortcuts: [['btn', 'px-2 py-1']],
      layers: new Map([['default', 1]]),
      theme,
      presets: [{ name: 'preset', theme }],
    }
    config.self = config
    return config
  }

  it('identifies a config by its content, rules included', () => {
    const fingerprint = fingerprintConfig({ version: '1', config: createConfig() })
    expect(fingerprint).toMatch(/^[0-9a-f]{40}$/)
    expect(fingerprintConfig({ version: '1', config: createConfig() })).toBe(fingerprint)

    expect(fingerprintConfig({ version: '2', config: createConfig() })).not.toBe(fingerprint)
    const changes: ((config: any) => void)[] = [
      config => config.rulesDynamic[0][0] = /^mx-(\d+)$/,
      config => config.rulesDynamic[0][1] = ([, d]: string[]) => ({ margin: `${d}rem` }),
      config => config.shortcuts.push(['card', 'p-4']),
      config => config.layers.set('late', 2),
      config => config.theme.colors.primary = '#456',
    ]
    for (const change of changes) {
      const config = createConfig()
      change(config)
      expect(fingerprintConfig({ version: '1', config })).not.toBe(fingerprint)
    }
  })

  it('caches the utilities a source uses, without the safelist', () => {
    const matched = new Set(['p-4', 'bg-red-100', 'm-2', 'gone'])
    const known = new Set(['m-2', 'p-4', 'bg-red-100', 'prose'])
    // Stable from start to start, whether the safelist was seeded or not
    expect(selectCachedUtilities(matched, known, new Set(['bg-red-100']))).toEqual(['m-2', 'p-4'])
  })

  it('notes the seeded tokens that a module brings in again', () => {
    const tokens = new Set(['seeded', 'stale'])
    const used = recordUse(tokens, new Set(['seeded', 'stale']))
    expect(tokens.add('seeded').add('fresh')).toBe(tokens)
    expect([...used]).toEqual(['seeded'])
    expect([...tokens]).toEqual(['seeded', 'stale', 'fresh'])
  })

  it('never matches when the config cannot be read', () => {
    const config = { count: 1n }
    expect(fingerprintConfig({ config })).toMatch(/^unknown-/)
  })

  it('answers known non-utilities from the generator cache', async () => {
    const uno = await createGenerator({ rules: [['flex', { display: 'flex' }]] })
    // A known answer stays as it is
    await uno.generate(new Set(['flex']))
    expect(seedRejectedTokens(uno, ['the', 'slide', 'the', 'flex'])).toBe(2)
    const matchVariants = vi.spyOn(uno, 'matchVariants')
    const { matched, css } = await uno.generate(new Set(['the', 'slide', 'flex', 'word']), { preflights: false })
    expect([...matched]).toEqual(['flex'])
    expect(css).toContain('display:flex')
    // Only the unknown word went through the generator
    expect(new Set(matchVariants.mock.calls.map(call => call[0]))).toEqual(new Set(['word']))
  })

  it('keeps the list for the config it was made with', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'slidev-unocss-'))
    try {
      const file = join(dir, 'nested', 'rejected.json')
      expect(await readRejectedTokens(file, 'a')).toEqual(new Set())

      await writeRejectedTokens(file, 'a', ['the', 'slide'])
      expect(JSON.parse(await readFile(file, 'utf-8'))).toEqual({ config: 'a', tokens: ['the', 'slide'] })
      expect(await readRejectedTokens(file, 'a')).toEqual(new Set(['the', 'slide']))
      // Another config may turn any of these words into a utility
      expect(await readRejectedTokens(file, 'b')).toEqual(new Set())

      await writeFile(file, '{"config":"a","tokens":["ok",1,null]}', 'utf-8')
      expect(await readRejectedTokens(file, 'a')).toEqual(new Set(['ok']))
      await writeFile(file, '["the"]', 'utf-8')
      expect(await readRejectedTokens(file, 'a')).toEqual(new Set())
      await writeFile(file, 'broken', 'utf-8')
      expect(await readRejectedTokens(file, 'a')).toEqual(new Set())
    }
    finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
