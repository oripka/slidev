import type { ResolvedSlidevOptions, SlidevPluginOptions } from '@slidev/types'
import type { UnocssPluginContext } from 'unocss'
import type { Plugin, PluginOption, ViteDevServer } from 'vite'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import fg from 'fast-glob'
import { expandVariantGroup } from 'unocss'
import UnoCSS from 'unocss/vite'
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
 * - a swap is only sent when the generated utilities actually changed.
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
      filterStyleUpdates(server, ctx)
      // Not for programmatic servers without a listener (tests, tooling)
      if (server.httpServer)
        await prewarmTokens(server, ctx, options)
    },
  }
}

/**
 * UnoCSS re-sends its stylesheet whenever a module adds a token, whether or
 * not that token is a utility. Prose in slides and notes adds tokens all the
 * time. Hold the update back for a moment, then drop it when nothing new was
 * generated.
 */
function filterStyleUpdates(server: ViteDevServer, ctx: UnocssPluginContext) {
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

  async function flush() {
    timer = undefined
    const updates = [...queued.values()]
    queued = new Map()
    queuedAt = 0
    try {
      await ctx.flushTasks()
      const { matched } = await ctx.uno.generate(ctx.tokens, { preflights: false })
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

async function prewarmTokens(server: ViteDevServer, ctx: UnocssPluginContext, options: ResolvedSlidevOptions) {
  const cacheFile = join(
    server.config.cacheDir,
    `slidev-unocss-${createHash('sha1').update(options.entry).digest('hex').slice(0, 10)}.json`,
  )

  // The initial config load clears the token set, wait for it.
  await ctx.ready

  // Utilities of the previous run: the first stylesheet is already complete.
  const seeded = new Set<string>()
  try {
    const cached = JSON.parse(await readFile(cacheFile, 'utf-8'))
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
  // Yield to the event loop, then wait until no request is in flight.
  async function idle() {
    await sleep(0)
    // eslint-disable-next-line no-unmodified-loop-condition -- changed by the request and close handlers
    while (!stopped && (active > 0 || Date.now() - lastActivity < 150))
      await sleep(50)
    return !stopped
  }

  async function* sources(): AsyncGenerator<string> {
    for (const slide of options.data.slides)
      yield `${JSON.stringify(slide.frontmatter)}\n${slide.content}`
    const files = new Set<string>()
    for (const root of [...options.roots, options.clientRoot]) {
      // The client ships its tokens as a safelist when it is an installed package
      if (root.includes('/node_modules/'))
        continue
      const found = await fg(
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

    // Resolve the unknown tokens in small slices. The generator caches each
    // verdict, so nothing here blocks the server for longer than one slice.
    // Only tokens that generate CSS join the set, which keeps it small.
    const fresh = [...found].filter(token => token.length <= MAX_TOKEN_LENGTH && !ctx.tokens.has(token))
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
    const { matched } = await ctx.uno.generate(ctx.tokens, { preflights: false })
    const known = new Set([...found, ...organic])
    const keep = [...matched].filter(token => known.has(token)).sort()
    await mkdir(dirname(cacheFile), { recursive: true })
    await writeFile(cacheFile, JSON.stringify(keep), 'utf-8')
  }

  const start = () => setTimeout(() => run().catch(error => server.config.logger.warn(`[slidev] UnoCSS token scan failed: ${error}`)), 500)
  if (server.httpServer!.listening)
    start()
  else
    server.httpServer!.once('listening', start)
}
