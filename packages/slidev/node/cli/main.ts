import type { BuildArgs, ResolvedSlidevOptions, SlidevConfig, SlidevData } from '@slidev/types'
import type { LogLevel, ViteDevServer } from 'vite'
import { exec, spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import * as readline from 'node:readline'
import { verifyConfig } from '@slidev/parser'
import { blue, bold, cyan, cyanBright, dim, gray, green, underline, yellow } from 'ansis'
import equal from 'fast-deep-equal'
import { getPort } from 'get-port-please'
import { version } from '../../package.json'
import type { CommandSpec, OptionsSpec } from './args'
import { runCli } from './args'
import { createServer } from '../commands/serve'
import { getThemeMeta, resolveTheme } from '../integrations/themes'
import { resolveOptions } from '../options'
import { parser } from '../parser'
import { getRoots, isInstalledGlobally, resolveEntry } from '../resolver'
import setupPreparser from '../setups/preparser'
import { updateFrontmatterPatch } from '../utils'
import { VIRTUAL_SLIDE_PREFIX } from '../virtual/slides'

const RE_NODE_MODULES_OR_GIT = /node_modules|\.git/

const CONFIG_RESTART_FIELDS: (keyof SlidevConfig)[] = [
  'routerMode',
  'fonts',
  'css',
  'mdc',
  'editor',
  'theme',
  'seoMeta',
]

const FILES_CHANGE_RESTART = [
  'handout-bottom.vue',
  'handout-cover.vue',
  'handout-ending.vue',
  'setup/shiki.ts',
  'setup/katex.ts',
  'setup/preparser.ts',
  'setup/transformers.ts',
  'setup/unocss.ts',
  'setup/vite-plugins.ts',
  'uno.config.ts',
  'unocss.config.ts',
  'vite.config.{js,ts,mjs,mts}',
]

setupPreparser()

const COMMON_OPTIONS: OptionsSpec = {
  theme: { type: 'string', alias: 't', describe: 'override theme' },
}

const EXPORT_OPTIONS: OptionsSpec = {
  'output': { type: 'string', describe: 'path to the output' },
  'handout': { type: 'boolean', describe: 'export handout PDF (one page per slide with notes and header/footer)' },
  'format': { type: 'string', choices: ['pdf', 'png', 'md'], describe: 'output format' },
  'timeout': { type: 'number', describe: 'timeout for rendering the print page' },
  'wait': { type: 'number', describe: 'wait for the specified ms before exporting' },
  'wait-until': { type: 'string', choices: ['networkidle', 'load', 'domcontentloaded', 'none'], describe: 'wait until the specified event before exporting each slide' },
  'range': { type: 'string', describe: 'page ranges to export, for example "1,4-5,6"' },
  'dark': { type: 'boolean', describe: 'export as dark theme' },
  'with-clicks': { type: 'boolean', alias: 'c', describe: 'export pages for every clicks' },
  'executable-path': { type: 'string', describe: 'executable to override playwright bundled browser' },
  'with-toc': { type: 'boolean', describe: 'export pages with outline' },
  'per-slide': { type: 'boolean', describe: 'export slide by slide' },
  'scale': { type: 'number', describe: 'scale factor for image export' },
  'omit-background': { type: 'boolean', describe: 'export png pages without the default browser background' },
}

const commands: CommandSpec[] = []

commands.push({
  name: '',
  describe: 'Start a local server for Slidev',
  positional: 'entry',
  options: {
    ...COMMON_OPTIONS,
    port: { type: 'number', alias: 'p', describe: 'port' },
    open: { type: 'boolean', alias: 'o', default: false, describe: 'open in browser' },
    remote: { type: 'string', optionalValue: true, describe: 'listen public host and enable remote control (optional password)' },
    log: { type: 'string', default: 'warn', choices: ['error', 'warn', 'info', 'silent'], describe: 'log level' },
    force: { type: 'boolean', alias: 'f', default: false, describe: 'force the optimizer to ignore the cache and re-bundle' },
    bind: { type: 'string', default: '0.0.0.0', describe: 'IP addresses the server listens on in remote mode' },
    base: { type: 'string', default: '/', describe: 'base URL. Example: /demo/' },
  },
  handler: async ({ entry, theme, port: userPort, open, log, remote, force, bind, base }) => {
    let server: ViteDevServer | undefined
    let port = 3030

    let lastRemoteUrl: string | undefined

    let restartTimer: ReturnType<typeof setTimeout> | undefined
    async function restartServer() {
      await server?.close()
      server = undefined
      clearTimeout(restartTimer)
      restartTimer = setTimeout(() => {
        console.log(yellow('\n  restarting...\n'))
        initServer()
      }, 500)
    }

    async function initServer() {
      const options = await resolveOptions({ entry, remote, theme, base }, 'dev')
      const host = remote !== undefined ? bind : 'localhost'
      port = userPort || await getPort({
        port: 3030,
        random: false,
        portRange: [3030, 4000],
        host,
      })
      server = (await createServer(
        options,
        {
          server: {
            port,
            strictPort: true,
            open,
            host,
            // @ts-expect-error Vite <= 4
            force,
          },
          optimizeDeps: {
            // Vite 5
            force,
          },
          logLevel: log as LogLevel,
          base,
        },
        {
          async loadData(loadedSource) {
            const { data: oldData, entry } = options
            const loaded = await parser.load(options.userRoot, entry, loadedSource, 'dev')

            const themeRaw = theme || loaded.headmatter.theme as string || 'default'
            if (options.themeRaw !== themeRaw) {
              console.log(yellow('\n  restarting on theme change\n'))
              restartServer()
              return false
            }
            // Because themeRaw is not changed, we don't resolve it again
            const themeMeta = options.themeRoots[0] ? await getThemeMeta(themeRaw, options.themeRoots[0]) : undefined
            const newData: SlidevData = {
              ...loaded,
              themeMeta,
              config: parser.resolveConfig(loaded.headmatter, themeMeta, entry),
            }

            if (CONFIG_RESTART_FIELDS.some(i => !equal(newData.config[i], oldData.config[i]))) {
              console.log(yellow('\n  restarting on config change\n'))
              restartServer()
              return false
            }

            if ((newData.features.katex && !oldData.features.katex)) {
              console.log(yellow('\n  restarting on feature change\n'))
              restartServer()
              return false
            }

            return newData
          },
        },
      ))

      await server.listen()

      lastRemoteUrl = printInfo(options, port, base, remote)

      return options
    }

    const SHORTCUTS = [
      {
        name: 'r',
        fullname: 'restart',
        action() {
          restartServer()
        },
      },
      {
        name: 'o',
        fullname: 'open',
        action() {
          openBrowser(`http://localhost:${port}${base}`)
        },
      },
      {
        name: 'e',
        fullname: 'edit',
        action() {
          exec(`code "${entry}"`)
        },
      },
      {
        name: 'q',
        fullname: 'quit',
        action() {
          try {
            server?.close()
          }
          finally {
            process.exit()
          }
        },
      },
      {
        name: 'c',
        fullname: 'qrcode',
        async action() {
          if (!lastRemoteUrl)
            return
          await import('uqr')
            .then(async (r) => {
              const code = r.renderUnicodeCompact(lastRemoteUrl!)
              console.log(`\n${dim('  QR Code for remote control: ')}\n  ${blue(lastRemoteUrl!)}\n`)
              console.log(code.split('\n').map(i => `  ${i}`).join('\n'))
            })
        },
      },
    ]

    function bindShortcut() {
      if (!process.stdin.isTTY)
        return
      process.stdin.resume()
      process.stdin.setEncoding('utf8')
      readline.emitKeypressEvents(process.stdin)
      if (process.stdin.isTTY)
        process.stdin.setRawMode(true)

      const onKeyPress = (str: string, key: { ctrl: boolean, name: string }) => {
        if (key.ctrl && key.name === 'c') {
          process.exit()
        }
        else {
          const [sh] = SHORTCUTS.filter(item => item.name === str)
          if (sh) {
            try {
              sh.action()
            }
            catch (err) {
              console.error(`Failed to execute shortcut ${sh.fullname}`, err)
            }
          }
        }
      }

      process.stdin.on('keypress', onKeyPress)
    }

    const { roots } = await initServer()
    bindShortcut()

    // Start watcher to restart server on file changes
    const { watch } = await import('chokidar')
    const watchGlobs = roots
      .filter(i => !i.includes('node_modules'))
      .flatMap(root => FILES_CHANGE_RESTART.map(i => path.join(root, i)))
    const watcher = watch(watchGlobs, {
      ignored: ['node_modules', '.git'],
      ignoreInitial: true,
      ignorePermissionErrors: true,
    })
    watcher.on('unlink', (file) => {
      console.log(yellow(`\n  file ${file} removed, restarting...\n`))
      restartServer()
    })
    watcher.on('add', (file) => {
      console.log(yellow(`\n  file ${file} added, restarting...\n`))
      restartServer()
    })
    watcher.on('change', (file) => {
      console.log(yellow(`\n  file ${file} changed, restarting...\n`))
      restartServer()
    })
  },
})

commands.push({
  name: 'build',
  describe: 'Build hostable SPA',
  positional: 'entries',
  options: {
    ...COMMON_OPTIONS,
    ...EXPORT_OPTIONS,
    'out': { type: 'string', alias: 'o', default: 'dist', describe: 'output dir' },
    'base': { type: 'string', describe: 'output base. Example: /demo/' },
    'download': { type: 'boolean', alias: 'd', describe: 'allow download as PDF' },
    'without-notes': { type: 'boolean', describe: 'exclude speaker notes from the built output' },
  },
  handler: async (args) => {
    const { entry, theme, base, download, out, 'without-notes': withoutNotes } = args
    const { build } = await import('../commands/build')

    for (const entryFile of entry as unknown as string[]) {
      const options = await resolveOptions({ entry: entryFile, theme, download, base, withoutNotes }, 'build')

      printInfo(options)
      await build(
        options,
        {
          base,
          build: {
            outDir: entry.length === 1 ? out : path.join(out, path.basename(entryFile, '.md')),
          },
        },
        { ...args, entry: entryFile } as BuildArgs,
      )
    }
  },
})

commands.push({
  name: 'format',
  describe: 'Format the markdown file',
  positional: 'entries',
  options: { ...COMMON_OPTIONS },
  handler: async ({ entry }) => {
    for (const entryFile of entry as unknown as string[]) {
      const md = await parser.parse(await fs.readFile(entryFile, 'utf-8'), entryFile)
      parser.prettify(md)
      await parser.save(md)
    }
  },
})

commands.push({
  name: 'theme',
  describe: 'Theme related operations (theme eject [entry] --dir <dir>)',
  positional: 'entries',
  options: {
    ...COMMON_OPTIONS,
    dir: { type: 'string', default: 'theme', describe: 'directory for the ejected theme' },
  },
  handler: async ({ entry: positionals, dir, theme: themeInput }) => {
    const [subcommand, entryRaw = 'slides.md'] = positionals as string[]
    if (subcommand !== 'eject') {
      console.error('Usage: slidev theme eject [entry] [--dir theme]')
      process.exit(1)
    }
    const entry = await resolveEntry(entryRaw)
    const roots = await getRoots(entry)
    const data = await parser.load(roots.userRoot, entry)
    let themeRaw = themeInput || data.headmatter.theme as string | null | undefined
    themeRaw = themeRaw === null ? 'none' : (themeRaw || 'default')
    if (themeRaw === 'none') {
      console.error('Cannot eject theme "none"')
      process.exit(1)
    }
    if ('/.'.includes(themeRaw[0]) || (themeRaw[0] !== '@' && themeRaw.includes('/'))) {
      console.error('Theme is already ejected')
      process.exit(1)
    }
    const [name, root] = (await resolveTheme(themeRaw, entry)) as [string, string]

    await fs.mkdir(path.resolve(dir), { recursive: true })
    await fs.cp(
      root,
      path.resolve(dir),
      {
        recursive: true,
        filter: i => !RE_NODE_MODULES_OR_GIT.test(path.relative(root, i)),
      },
    )

    const dirPath = `./${dir}`
    const firstSlide = data.entry.slides[0]
    updateFrontmatterPatch(firstSlide, { theme: dirPath })
    parser.prettifySlide(firstSlide)
    await parser.save(data.entry)

    console.log(`Theme "${name}" ejected successfully to "${dirPath}"`)
  },
})

// Before an export opens its pages, compile every slide and what it imports (layouts,
// components). UnoCSS then knows every class up front, so each page loads one complete
// stylesheet instead of being sent dozens of updates (and recomputing all styles each time)
// while other slides compile. Output is the same; only the order of the work changes.
async function warmSlideModules(server: ViteDevServer, count: number, entry: string) {
  const start = Date.now()
  const seen = new Set<string>()
  const queue: string[] = [entry, ...Array.from({ length: count }, (_, i) => `${VIRTUAL_SLIDE_PREFIX}${i + 1}/md`)]
  const worker = async () => {
    while (queue.length) {
      const url = queue.shift()!
      if (seen.has(url))
        continue
      seen.add(url)
      try {
        await server.transformRequest(url)
        const mod = await server.moduleGraph.getModuleByUrl(url)
        for (const dep of mod?.importedModules ?? []) {
          if (dep.url && !seen.has(dep.url) && !dep.url.includes('node_modules') && !dep.url.startsWith('/@id/'))
            queue.push(dep.url)
        }
      }
      catch {}
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker))
  if (process.env.SLIDEV_EXPORT_TIMING)
    console.warn(`[export-timing] warmed ${seen.size} modules in ${((Date.now() - start) / 1000).toFixed(1)}s`)
}

commands.push({
  name: 'export',
  describe: 'Export slides to PDF',
  positional: 'entries',
  options: { ...COMMON_OPTIONS, ...EXPORT_OPTIONS },
  handler: async (args) => {
    const { entry, theme } = args
    const { exportSlides, getExportOptions } = await import('../commands/export')
    const candidatePort = await getPort(12445)

    let warned = false
    for (const entryFile of entry as unknown as string) {
      const options = await resolveOptions({ entry: entryFile, theme }, 'export')

      if (options.data.config.browserExporter !== false && !warned) {
        warned = true
        console.log(cyanBright('[Slidev] Try the new browser exporter!'))
        console.log(
          cyanBright('You can use the browser exporter instead by starting the dev server as normal and visit'),
          `${blue('localhost:')}${dim('<port>')}${blue('/export')}\n`,
        )
      }

      let server: ViteDevServer | undefined
      try {
        server = await createServer(
          options,
          {
            server: { port: candidatePort },
            clearScreen: false,
          },
        )
        await server.listen(candidatePort)
        const port = getViteServerPort(server)
        printInfo(options)
        if (process.env.SLIDEV_EXPORT_WARM !== '0')
          await warmSlideModules(server, options.data.slides.length, `/@fs${path.join(options.clientRoot, 'main.ts')}`)
        const result = await exportSlides({
          port,
          ...getExportOptions({ ...args, entry: entryFile }, options),
        })
        console.log(`${green('  ✓ ')}${dim('exported to ')}${result}\n`)
      }
      finally {
        await server?.close()
      }
    }

    process.exit(0)
  },
})

commands.push({
  name: 'export-notes',
  describe: 'Export slide notes to PDF',
  positional: 'entries',
  options: {
    output: { type: 'string', describe: 'path to the output' },
    timeout: { type: 'number', default: 30000, describe: 'timeout for rendering the print page' },
    wait: { type: 'number', default: 0, describe: 'wait for the specified ms before exporting' },
  },
  handler: async ({
    entry,
    output,
    timeout,
    wait,
  }) => {
    const { exportNotes } = await import('../commands/export')
    const candidatePort = await getPort(12445)

    for (const entryFile of entry as unknown as string[]) {
      const options = await resolveOptions({ entry: entryFile }, 'export')
      let server: ViteDevServer | undefined
      try {
        server = await createServer(
          options,
          {
            server: { port: candidatePort },
            clearScreen: false,
          },
        )
        await server.listen(candidatePort)
        const port = getViteServerPort(server)

        printInfo(options)

        const result = await exportNotes({
          port,
          output: output || (options.data.config.exportFilename ? `${options.data.config.exportFilename}-notes` : `${path.basename(entryFile, '.md')}-export-notes`),
          timeout,
          wait,
        })
        console.log(`${green('  ✓ ')}${dim('exported to ')}${result}\n`)
      }
      finally {
        await server?.close()
      }
    }

    process.exit(0)
  },
})

runCli('slidev', version, commands).catch((e) => {
  console.error(e)
  process.exit(1)
})

function getViteServerPort(server: ViteDevServer): number {
  const address = server.httpServer?.address()
  if (address && typeof address === 'object')
    return address.port
  throw new Error('Failed to get Vite server port')
}

function printInfo(
  options: ResolvedSlidevOptions,
  port?: number,
  base?: string,
  remote?: string,
) {
  if (base && (!base.startsWith('/') || !base.endsWith('/'))) {
    console.error('Base URL must start and end with a slash "/"')
    process.exit(1)
  }

  console.log()
  console.log()
  console.log(`  ${cyan('●') + blue('■') + yellow('▲')}`)
  console.log(`${bold('  Slidev')}  ${blue(`v${version}`)} ${isInstalledGlobally.value ? yellow('(global)') : ''}`)
  console.log()

  verifyConfig(options.data.config, options.data.themeMeta, v => console.warn(yellow(`  ! ${v}`)))

  console.log(dim('  theme       ') + (options.theme ? green(options.theme) : gray('none')))
  console.log(dim('  css engine  ') + blue('unocss'))
  console.log(dim('  entry       ') + dim(path.normalize(path.dirname(options.entry)) + path.sep) + path.basename(options.entry))

  if (port) {
    const baseText = base?.slice(0, -1) || ''
    const portAndBase = port + baseText
    const baseUrl = `http://localhost:${bold(portAndBase)}`
    const query = remote ? `?password=${remote}` : ''
    const presenterPath = `${options.data.config.routerMode === 'hash' ? '/#/' : '/'}presenter/${query}`
    const entryPath = `${options.data.config.routerMode === 'hash' ? '/#/' : '/'}entry${query}/`
    const overviewPath = `${options.data.config.routerMode === 'hash' ? '/#/' : '/'}overview${query}/`
    console.log()
    console.log(`${dim('  public slide show ')}  > ${cyan(`${baseUrl}/`)}`)
    if (query)
      console.log(`${dim('  private slide show ')} > ${cyan(`${baseUrl}/${query}`)}`)
    if (options.utils.define.__SLIDEV_FEATURE_PRESENTER__)
      console.log(`${dim('  presenter mode ')}     > ${blue(`${baseUrl}${presenterPath}`)}`)
    console.log(`${dim('  slides overview ')}    > ${blue(`${baseUrl}${overviewPath}`)}`)
    if (options.utils.define.__SLIDEV_FEATURE_BROWSER_EXPORTER__)
      console.log(`${dim('  export slides')}       > ${blue(`${baseUrl}/export/`)}`)

    let lastRemoteUrl = ''

    if (remote !== undefined) {
      Object.values(os.networkInterfaces())
        .forEach(v => (v || [])
          .filter(details => String(details.family).slice(-1) === '4' && !details.address.includes('127.0.0.1'))
          .forEach(({ address }) => {
            lastRemoteUrl = `http://${address}:${portAndBase}${entryPath}`
            console.log(`${dim('  remote control ')}     > ${blue(lastRemoteUrl)}`)
          }))
    }
    else {
      console.log(`${dim('  remote control ')}     > ${dim('pass --remote to enable')}`)
    }

    console.log()
    console.log(`${dim('  shortcuts ')}          > ${underline('r')}${dim('estart | ')}${underline('o')}${dim('pen | ')}${underline('e')}${dim('dit | ')}${underline('q')}${dim('uit')}${lastRemoteUrl ? ` | ${dim('qr')}${underline('c')}${dim('ode')}` : ''}`)

    return lastRemoteUrl
  }
}

function openBrowser(url: string) {
  const [cmd, args] = process.platform === 'darwin'
    ? ['open', [url]]
    : process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '""', url]]
      : ['xdg-open', [url]]
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref()
}
