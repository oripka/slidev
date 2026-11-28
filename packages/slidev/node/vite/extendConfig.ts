import type { ResolvedSlidevOptions } from '@slidev/types'
import type { Plugin, UserConfig } from 'vite'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { slash, uniq } from '@antfu/utils'
import { createResolve } from 'mlly'
import { mergeConfig } from 'vite'
import { isInstalledGlobally, resolveImportPath, toAtFS } from '../resolver'
import { VIRTUAL_SLIDE_PREFIX } from '../virtual/slides'

const RE_SLIDEV_CLIENT = /^@slidev\/client$/
const RE_SLIDEV_CLIENT_SUBPATH = /^@slidev\/client\/(.*)/
const RE_SLIDEV_VIRTUAL = /^#slidev\/(.*)/
const RE_VUE_DEVTOOLS_API = /^@vue\/devtools-api$/
const RE_MONACO_EDITOR = /\/monaco-editor(?:-core)?\//
const RE_VUEUSE_CORE = /^@vueuse\/core$/
const RE_VUEUSE_SHARED = /^@vueuse\/shared$/

const INCLUDE_GLOBAL = [
  '@typescript/ata',
  'file-saver',
  'lz-string',
  'recordrtc',
  'typescript',
  'yaml',
  'pptxgenjs',
  'ansis',
]

// Vue-free transitive deps of excluded client deps. Pre-bundling them avoids
// the browser fetching each of their ESM files individually on first load.
const INCLUDE_NESTED = [
  '@vueuse/motion > popmotion',
  '@vueuse/motion > framesync',
  '@vueuse/motion > style-value-types',
  '@unhead/vue > unhead',
  '@unhead/vue > unhead/client',
  '@unhead/vue > unhead/plugins',
  '@unhead/vue > unhead/scripts',
  '@unhead/vue > unhead/utils',
  '@unhead/vue > hookable',
  // rough-notation imports these subpaths, not the package entry
  '@slidev/rough-notation > roughjs/bin/core',
  '@slidev/rough-notation > roughjs/bin/generator',
  '@slidev/rough-notation > roughjs/bin/math',
  '@slidev/rough-notation > roughjs/bin/renderer',
  'floating-vue > @floating-ui/dom',
]

const INCLUDE_LOCAL = [...INCLUDE_GLOBAL, ...INCLUDE_NESTED].map(i => `@slidev/cli > @slidev/client > ${i}`)

// @keep-sorted
const EXCLUDE_GLOBAL = [
  '@antfu/utils',
  '@shikijs/monaco',
  '@shikijs/vitepress-twoslash/client',
  '@slidev/client',
  '@slidev/client/constants',
  '@slidev/client/context',
  '@slidev/client/logic/dark',
  '@slidev/parser',
  '@slidev/parser/core',
  '@slidev/rough-notation',
  '@slidev/types',
  '@unhead/vue',
  '@unocss/reset',
  '@vueuse/core',
  '@vueuse/math',
  '@vueuse/motion',
  '@vueuse/shared',
  'drauu',
  'floating-vue',
  'fuse.js',
  'mermaid',
  'monaco-editor',
  'shiki-magic-move/vue',
  'shiki',
  'shiki/core',
  'vue-demi',
  'vue-router',
  'vue',
]

const EXCLUDE_LOCAL = EXCLUDE_GLOBAL

const ASYNC_MODULES = [
  'file-saver',
  'vue',
  '@vue',
]

export function createConfigPlugin(options: ResolvedSlidevOptions): Plugin {
  // Same as Vite's default resolve conditions
  const resolveConditions = ['import', 'module', 'browser', 'default', options.mode === 'build' ? 'production' : 'development']
  const resolveClientDep = createResolve({
    conditions: resolveConditions,
    url: pathToFileURL(options.clientRoot),
  })
  return {
    name: 'slidev:config',
    async config(config) {
      // Decks and themes often depend on their own, older VueUse. Serving it
      // next to the client's copy doubles what the browser fetches and parses
      // for the same composables, so every import resolves to the client's.
      const vueuseAlias: { find: RegExp, replacement: string }[] = []
      try {
        const core = await resolveClientDep('@vueuse/core')
        const shared = await createResolve({ conditions: resolveConditions, url: core })('@vueuse/shared')
        vueuseAlias.push(
          { find: RE_VUEUSE_CORE, replacement: fileURLToPath(core) },
          { find: RE_VUEUSE_SHARED, replacement: fileURLToPath(shared) },
        )
      }
      catch {}

      const injection: UserConfig = {
        define: options.utils.define,
        resolve: {
          alias: [
            {
              find: RE_SLIDEV_CLIENT,
              replacement: `${toAtFS(options.clientRoot)}/index.ts`,
            },
            {
              find: RE_SLIDEV_CLIENT_SUBPATH,
              replacement: `${toAtFS(options.clientRoot)}/$1`,
            },
            {
              find: RE_SLIDEV_VIRTUAL,
              replacement: '/@slidev/$1',
            },
            {
              find: 'vue',
              replacement: await resolveImportPath('vue/dist/vue.esm-bundler.js', true),
            },
            // Dev only: keep the devtools code out of the first load (logic/devtools-stub.ts).
            ...(options.mode === 'dev'
              ? [{ find: RE_VUE_DEVTOOLS_API, replacement: `${toAtFS(options.clientRoot)}/logic/devtools-stub.ts` }]
              : []),
            ...vueuseAlias,
            ...(isInstalledGlobally.value
              ? await Promise.all(INCLUDE_GLOBAL.map(async dep => ({
                  find: dep,
                  replacement: fileURLToPath(await resolveClientDep(dep)),
                })))
              : []
            ),
          ],
          dedupe: ['vue'],
        },
        optimizeDeps: isInstalledGlobally.value
          ? {
              exclude: EXCLUDE_GLOBAL,
              include: INCLUDE_GLOBAL,
            }
          : {
              // We need to specify the full deps path for non-hoisted modules
              exclude: EXCLUDE_LOCAL,
              include: INCLUDE_LOCAL,
            },
        css: {
          postcss: {
            plugins: [
              await import('postcss-nested').then(r => (r.default || r)()) as any,
            ],
          },
        },
        server: {
          fs: {
            strict: true,
            allow: uniq([
              options.userWorkspaceRoot,
              options.clientRoot,
              // Special case for PNPM global installation
              isInstalledGlobally.value
                ? slash(options.cliRoot).replace(/\/\.pnpm\/.*$/gi, '')
                : options.cliRoot,
              ...options.roots,
            ]),
          },
          // Transform the entry and the play view while the browser is still opening
          ...(options.mode === 'dev' && {
            warmup: {
              clientFiles: [join(options.clientRoot, 'main.ts'), join(options.clientRoot, 'pages/play.vue')],
            },
          }),
        },
        publicDir: join(options.userRoot, 'public'),
        build: {
          rollupOptions: {
            output: {
              chunkFileNames(chunkInfo) {
                const DEFAULT = 'assets/[name]-[hash].js'

                // Already handled in manualChunks
                if (chunkInfo.name.includes('/'))
                  return DEFAULT

                // Over 60% of the chunk is slidev client code, we put it into slidev chunk
                if (chunkInfo.moduleIds.filter(i => isSlidevClient(i)).length > chunkInfo.moduleIds.length * 0.6)
                  return 'assets/slidev/[name]-[hash].js'

                // Monaco Editor
                if (chunkInfo.moduleIds.filter(i => i.match(RE_MONACO_EDITOR)).length > chunkInfo.moduleIds.length * 0.6)
                  return 'assets/monaco/[name]-[hash].js'

                return DEFAULT
              },
              manualChunks(id) {
                if (id.startsWith('/@slidev-monaco-types/') || id.includes('/@slidev/monaco-types') || id.endsWith('?monaco-types&raw'))
                  return 'monaco/bundled-types'
                if (id.includes('/shiki/') || id.includes('/@shikijs/'))
                  return `modules/shiki`
                if (id.startsWith('~icons/'))
                  return 'modules/unplugin-icons'
                // It seems that moving slides out will breaks the production build
                // Would need to find a better way to handle this
                // const slideMatch = id.match(/\/@slidev\/slides\/(\d+)/)
                // if (slideMatch && !id.includes('.frontmatter'))
                //   return `slides/${slideMatch[1]}`

                const matchedAsyncModule = ASYNC_MODULES.find(i => id.includes(`/node_modules/${i}`))
                if (matchedAsyncModule)
                  return `modules/${matchedAsyncModule.replace('@', '').replace('/', '-')}`
              },
            },
          },
        },
        cacheDir: isInstalledGlobally.value ? join(options.cliRoot, 'node_modules/.vite') : undefined,
      }

      function isSlidevClient(id: string) {
        return id.includes('/@slidev/') || id.includes('/slidev/packages/client/') || id.includes('/@vueuse/')
      }

      // function getNodeModuleName(path: string) {
      //   const nodeModuelsMatch = [...path.matchAll(/node_modules\/(@[^/]+\/[^/]+|[^/]+)\//g)]
      //   if (nodeModuelsMatch.length)
      //     return nodeModuelsMatch[nodeModuelsMatch.length - 1][1]
      // }

      return mergeConfig(injection, config)
    },
    configureServer(server) {
      if (options.mode === 'dev') {
        server.httpServer?.once('listening', () => {
          server.warmupRequest(`${VIRTUAL_SLIDE_PREFIX}1/md`).catch(() => {})
        })
      }
      // serve our index.html after vite history fallback
      return () => {
        server.middlewares.use(async (req, res, next) => {
          if (req.url === '/index.html') {
            const headers = server.config.server.headers ?? {}

            for (const header in headers) {
              res.setHeader(header, headers[header]!)
            }

            res.setHeader('Content-Type', 'text/html')
            res.statusCode = 200
            res.end(options.utils.indexHtml)
            return
          }
          next()
        })
      }
    },
  }
}
