import type { ResolvedSlidevOptions, SlidevPluginOptions } from '@slidev/types'
import type { UnocssPluginContext } from '@unocss/core'
import type { Plugin, PluginOption, ViteDevServer } from 'vite'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { glob } from 'tinyglobby'
import { expandVariantGroup } from '@unocss/core'
import UnoCSS from '@unocss/vite'
import setupUnocss from '../setups/unocss'

const RE_UNO_ENTRY = /\/__uno(?:_[^/]*)?\.css/
const SCAN_SLICE_BYTES = 64 * 1024
const WARM_SLICE_TOKENS = 150
const MAX_TOKEN_LENGTH = 120

export async function createUnocssPlugin(
  options: ResolvedSlidevOptions,
  pluginOptions: SlidevPluginOptions,
): Promise<PluginOption> {
  const unocss = UnoCSS({
    configFile: false,
    // Only matters in dev: the stylesheet module would hold up the start of the
    // app until the server has confirmed the sheet, then another 100 ms. The
    // sheet is complete from the first request (see below), later utilities
    // arrive by HMR.
    hmrTopLevelAwait: false,
    ...await setupUnocss(options),
    ...pluginOptions.unocss,
  })
  if (options.mode !== 'dev')
    return unocss
  return [unocss, createUnocssDevPlugin(options)]
}

/**
 * In dev, UnoCSS learns its tokens one module at a time. With a large deck the
 * stylesheet therefore grows on almost every slide that is opened for the first
 * time, and every growth swaps the whole sheet in the browser: a full style
 * recalculation in the middle of a navigation or of an overview fill.
 *
 * This plugin makes the sheet complete early and keeps it stable:
 * - the utilities found in the previous run are known from the first request,
 * - every slide and component is scanned in the background while the server
 *   is idle, in slices small enough to never hold up a request,
 * - a swap is only sent when the generated utilities actually changed,
 * - the sheet is generated once per set of tokens, not once per request.
 */
function createUnocssDevPlugin(options: ResolvedSlidevOptions): Plugin {
  return {
    name: 'slidev:unocss-dev',
    apply: 'serve',
    async configureServer(server) {
      const api = server.config.plugins.find(p => p.name === 'unocss:api')?.api as { getContext?: () => UnocssPluginContext } | undefined
      const ctx = api?.getContext?.()
      if (!ctx)
        return
      // The generator exists once the config is loaded
      await ctx.ready
      reuseGeneratedCss(ctx)
      // Not for programmatic servers without a listener (tests, tooling)
      const idle = server.httpServer ? watchActivity(server) : undefined
      filterStyleUpdates(server, ctx, idle)
      if (idle)
        await prewarmTokens(server, ctx, options, idle)
    },
  }
}

/**
 * Background work waits for the browser: the returned function yields to the
 * event loop, then resolves once no request is in flight and none ended in the
 * last 150 ms. It resolves to false when the server has closed.
 */
function watchActivity(server: ViteDevServer) {
  let stopped = false
  let active = 0
  let lastActivity = Date.now()
  server.middlewares.use((_req, res, next) => {
    active++
    lastActivity = Date.now()
    res.once('close', () => {
      active--
      lastActivity = Date.now()
    })
    next()
  })
  server.httpServer!.once('close', () => {
    stopped = true
  })

  const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
  return async function idle() {
    await sleep(0)
    // eslint-disable-next-line no-unmodified-loop-condition -- changed by the request and close handlers
    while (!stopped && (active > 0 || Date.now() - lastActivity < 150))
      await sleep(50)
    return !stopped
  }
}

/**
 * UnoCSS generates the whole stylesheet for every request of it, and again on
 * every page load, when the page asks whether its sheet is still current. With
 * the utilities of a large deck each run takes a few hundred milliseconds in
 * which the server answers nothing else.
 *
 * Tokens only accumulate, so the same number of tokens gives the same sheet:
 * keep the result until a token joins or the config reloads.
 */
export function reuseGeneratedCss(ctx: Pick<UnocssPluginContext, 'uno' | 'tokens' | 'onReload'>) {
  const uno = ctx.uno
  const generate = uno.generate.bind(uno) as (input: unknown, options?: object) => Promise<unknown>
  const results = new Map<string, { size: number, result: Promise<unknown> }>()
  // The last result per options and how many utilities it matched. Most new
  // tokens are prose that matches nothing: the same utilities give the same
  // sheet, and the old result keeps the layers it has already put together.
  const sheets = new Map<string, { matched: number, value: unknown }>()
  let epoch = 0

  ctx.onReload(() => {
    results.clear()
    sheets.clear()
    epoch++
  })

  uno.generate = ((input: unknown, options?: object) => {
    if (input !== ctx.tokens)
      return generate(input, options)
    const key = JSON.stringify(options ?? {})
    const known = results.get(key)
    if (known?.size === ctx.tokens.size)
      return known.result
    const started = epoch
    const result = generate(input, options).then((value: any) => {
      const matched = value?.matched?.size
      if (typeof matched !== 'number' || started !== epoch)
        return value
      const last = sheets.get(key)
      if (last?.matched === matched)
        return last.value
      sheets.set(key, { matched, value })
      return value
    })
    // The safelist joins the tokens at the start of the call: count after it
    const entry = { size: ctx.tokens.size, result }
    results.set(key, entry)
    result.catch(() => {
      if (results.get(key) === entry)
        results.delete(key)
    })
    return result
  }) as typeof uno.generate
}

/**
 * UnoCSS re-sends its stylesheet whenever a module adds a token, whether or
 * not that token is a utility. Prose in slides and notes adds tokens all the
 * time. Hold the update back for a moment, then drop it when nothing new was
 * generated.
 */
function filterStyleUpdates(server: ViteDevServer, ctx: UnocssPluginContext, idle?: () => Promise<boolean>) {
  const send = server.ws.send.bind(server.ws) as (...args: any[]) => void
  // Number of matched tokens at the last swap. Tokens only accumulate, so an
  // unchanged count means an unchanged sheet; a config reload resets it.
  let baseline = -1
  let queued = new Map<string, any>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let queuedAt = 0

  ctx.onReload(() => {
    baseline = -1
  })

  // Every update means that UnoCSS has thrown away the compiled stylesheet,
  // also for a token that generates nothing. Compile it again once the server
  // is quiet: the next page load then finds it ready, like any other module.
  const stale = new Set<string>()
  let compileRun = 0
  function compileWhenQuiet(updates: { path: string }[]) {
    if (!idle)
      return
    for (const update of updates) {
      if (RE_UNO_ENTRY.test(update.path))
        stale.add(update.path)
    }
    const run = ++compileRun
    setTimeout(async () => {
      if (run !== compileRun || !await idle() || run !== compileRun)
        return
      const paths = [...stale]
      stale.clear()
      // Answers from the cache when a page has asked for the sheet in the meantime
      for (const path of paths)
        server.warmupRequest(path).catch(() => {})
    }, 300)
  }

  async function flush() {
    timer = undefined
    const updates = [...queued.values()]
    queued = new Map()
    queuedAt = 0
    compileWhenQuiet(updates)
    try {
      await ctx.flushTasks()
      // The same call as the stylesheet request that follows a swap: one run serves both
      const { matched } = await ctx.uno.generate(ctx.tokens)
      if (matched.size === baseline)
        return
      baseline = matched.size
    }
    catch {
      // Never lose an update because the check failed
    }
    send({ type: 'update', updates })
  }

  server.ws.send = ((...args: any[]) => {
    const payload = args[0]
    const updates = payload?.type === 'update' && Array.isArray(payload.updates) ? payload.updates : undefined
    if (!updates?.some((update: any) => RE_UNO_ENTRY.test(update.path)))
      return send(...args)
    for (const update of updates)
      queued.set(update.path, update)
    queuedAt ||= Date.now()
    if (timer)
      clearTimeout(timer)
    timer = setTimeout(flush, Date.now() - queuedAt > 300 ? 0 : 80)
  }) as typeof server.ws.send
}

/**
 * The words of the deck that are not utilities, as an earlier run found them.
 * Whether a word is a utility depends on the config alone, so the list is
 * only valid for the config it was made with.
 */
export async function readRejectedTokens(file: string, config: string): Promise<Set<string>> {
  let text: string | undefined
  try {
    text = await readFile(file, 'utf-8')
  }
  catch {}
  return parseRejectedTokens(text, config)
}

export function parseRejectedTokens(text: string | undefined, config: string): Set<string> {
  try {
    const cached = text ? JSON.parse(text) : undefined
    if (cached?.config === config && Array.isArray(cached.tokens))
      return new Set(cached.tokens.filter((token: unknown) => typeof token === 'string'))
  }
  catch {}
  return new Set()
}

export async function writeRejectedTokens(file: string, config: string, tokens: string[]) {
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify({ config, tokens }), 'utf-8')
}

/**
 * Identifies a resolved UnoCSS config, including its rules, variants and
 * shortcuts: functions and patterns count by their source.
 */
export function fingerprintConfig(uno: { version?: string, config: unknown }): string {
  const seen = new WeakSet<object>()
  try {
    const json = JSON.stringify(uno.config, (_key, value) => {
      if (typeof value === 'function' || value instanceof RegExp)
        return String(value)
      if (value instanceof Map || value instanceof Set)
        value = [...value]
      if (typeof value === 'object' && value !== null) {
        // Shared and circular parts once
        if (seen.has(value))
          return '[seen]'
        seen.add(value)
      }
      return value
    })
    return createHash('sha1').update(`${uno.version}\n${json}`).digest('hex')
  }
  catch {
    // Matches no stored list
    return `unknown-${Date.now()}`
  }
}

/**
 * The utilities worth seeding on the next start: what generated CSS and is
 * still used by a source, without the safelist.
 */
export function selectCachedUtilities(matched: Iterable<string>, known: Set<string>, safelist: Set<string>): string[] {
  return [...matched].filter(token => known.has(token) && !safelist.has(token)).sort()
}

/**
 * A seeded token is in the set before any module asks for it, so the set does
 * not show whether one still does. Notes the watched tokens that are added again.
 */
export function recordUse(tokens: Set<string>, watched: Set<string>): Set<string> {
  const used = new Set<string>()
  const add = tokens.add
  tokens.add = function (token) {
    if (watched.has(token))
      used.add(token)
    return add.call(this, token)
  }
  return used
}

/**
 * Every word a module brings in joins the token set, and the next stylesheet
 * run asks the generator about it: a pass over all variants and rules per
 * word, a few seconds for the prose of a large deck. The words an earlier run
 * found to generate nothing get that answer up front, in the generator's own
 * cache (as it stores a miss), so they cost a lookup. Returns how many.
 */
export function seedRejectedTokens(uno: { cache: Map<string, unknown> }, rejected: Iterable<string>) {
  let count = 0
  for (const token of rejected) {
    if (!uno.cache.has(token)) {
      uno.cache.set(token, null)
      count++
    }
  }
  return count
}

/**
 * Token caches of the server's own cache folder, else of the deck's default
 * one: a server with a cache folder of its own (as PDF exports use) starts
 * from what the dev server learned instead of from nothing. Writes go to the
 * server's own folder.
 */
async function readTokenCache(server: ViteDevServer, file: string) {
  const dirs = [server.config.cacheDir, join(server.config.root, 'node_modules/.vite')]
  for (const dir of new Set(dirs)) {
    try {
      return await readFile(join(dir, file), 'utf-8')
    }
    catch {}
  }
  return undefined
}

async function prewarmTokens(server: ViteDevServer, ctx: UnocssPluginContext, options: ResolvedSlidevOptions, idle: () => Promise<boolean>) {
  const cacheName = `slidev-unocss-${createHash('sha1').update(options.entry).digest('hex').slice(0, 10)}`
  const cacheFile = join(server.config.cacheDir, `${cacheName}.json`)
  const rejectedFile = join(server.config.cacheDir, `${cacheName}-rejected.json`)

  // Words that generated nothing in an earlier run with this config, before
  // the first module is transformed
  const config = fingerprintConfig(ctx.uno)
  const rejected = parseRejectedTokens(await readTokenCache(server, `${cacheName}-rejected.json`), config)
  seedRejectedTokens(ctx.uno as unknown as { cache: Map<string, unknown> }, rejected)

  // Utilities of the previous run: the first stylesheet is already complete.
  const seeded = new Set<string>()
  try {
    const cached = JSON.parse(await readTokenCache(server, `${cacheName}.json`) ?? '')
    if (Array.isArray(cached)) {
      for (const token of cached) {
        if (typeof token === 'string' && !ctx.tokens.has(token)) {
          seeded.add(token)
          ctx.tokens.add(token)
        }
      }
    }
  }
  catch {}
  const reused = recordUse(ctx.tokens, seeded)

  async function* sources(): AsyncGenerator<string> {
    for (const slide of options.data.slides)
      yield `${JSON.stringify(slide.frontmatter)}\n${slide.content}`
    const files = new Set<string>()
    for (const root of [...options.roots, options.clientRoot]) {
      // The client ships its tokens as a safelist when it is an installed package
      if (root.includes('/node_modules/'))
        continue
      const found = await glob(
        ['*.vue', '{components,layouts,pages,internals,builtin}/**/*.vue'],
        { cwd: root, absolute: true, onlyFiles: true, ignore: ['**/node_modules/**'] },
      )
      found.forEach(file => files.add(file))
    }
    for (const file of files) {
      try {
        yield await readFile(file, 'utf-8')
      }
      catch {}
    }
  }

  async function run() {
    const found = new Set<string>()
    let bytes = 0
    for await (const code of sources()) {
      bytes += code.length
      if (bytes > SCAN_SLICE_BYTES) {
        bytes = 0
        if (!await idle())
          return
      }
      await ctx.uno.applyExtractors(expandVariantGroup(code), undefined, found)
    }

    // Most of what the extractors find is prose. Asking the generator about
    // every word takes seconds with a large deck, so the words it turned down
    // are remembered and only new ones are asked about (read at the start).
    if (!await idle())
      return

    // Resolve the unknown tokens in small slices. The generator caches each
    // verdict, so nothing here blocks the server for longer than one slice.
    // Only tokens that generate CSS join the set, which keeps it small.
    const candidates = [...found].filter(token => token.length <= MAX_TOKEN_LENGTH)
    const fresh = candidates.filter(token => !ctx.tokens.has(token) && !rejected.has(token))
    const useful: string[] = []
    for (let i = 0; i < fresh.length; i += WARM_SLICE_TOKENS) {
      if (!await idle())
        return
      const { matched } = await ctx.uno.generate(new Set(fresh.slice(i, i + WARM_SLICE_TOKENS)), { preflights: false, safelist: false })
      matched.forEach(token => useful.push(token))
    }
    if (!await idle())
      return

    // Tokens the session picked up on its own, before the scan results join
    const organic = [...ctx.tokens].filter(token => !seeded.has(token))
    const before = ctx.tokens.size
    useful.forEach(token => ctx.tokens.add(token))
    if (ctx.tokens.size > before)
      ctx.invalidate()

    // Remember what generated CSS, without keeping utilities that no source uses any more
    const { matched } = await ctx.uno.generate(ctx.tokens)
    const known = new Set([...found, ...organic, ...reused])
    // The generator adds the safelist to whatever it is given. Those tokens
    // need no place in the cache: seeded, they would look unused on the next
    // start and leave it, only to come back the start after.
    const safelist = new Set<string>()
    await ctx.uno.generate(safelist, { preflights: false })
    const keep = selectCachedUtilities(matched, known, safelist)
    await mkdir(dirname(cacheFile), { recursive: true })
    await writeFile(cacheFile, JSON.stringify(keep), 'utf-8')
    // And what did not. A word that became a utility after all, because a
    // module brought it in, leaves the list here.
    await writeRejectedTokens(rejectedFile, config, candidates.filter(token => !matched.has(token)))
  }

  const start = () => setTimeout(() => run().catch(error => server.config.logger.warn(`[slidev] UnoCSS token scan failed: ${error}`)), 500)
  if (server.httpServer!.listening)
    start()
  else
    server.httpServer!.once('listening', start)
}
