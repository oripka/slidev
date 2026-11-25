import type { ResolvedSlidevOptions, SlidevPluginOptions } from '@slidev/types'
import type { Options as VueJSXPluginOptions } from '@vitejs/plugin-vue-jsx'
import type { Plugin, ResolvedConfig } from 'vite'
import Vue from '@vitejs/plugin-vue'

const RE_VUE_EXT = /\.vue$/
const RE_VUE_QUERY_VUE = /\.vue\?vue/
const RE_VUE_QUERY_V = /\.vue\?v=/
const RE_MD_EXT = /\.md$/
const RE_MD_QUERY_VUE = /\.md\?vue/
const RE_JSX_EXT = /\.[jt]sx$/
const RE_TS_EXT = /\.ts$/
const RE_JS_EXT = /\.jsx?$/
const RE_JSX_ID = /\.[jt]sx(?:$|\?)/

const customElements = new Set([
  // katex
  'annotation',
  'math',
  'menclose',
  'mfrac',
  'mglyph',
  'mi',
  'mlabeledtr',
  'mn',
  'mo',
  'mover',
  'mpadded',
  'mphantom',
  'mroot',
  'mrow',
  'mspace',
  'msqrt',
  'mstyle',
  'msub',
  'msubsup',
  'msup',
  'mtable',
  'mtd',
  'mtext',
  'mtr',
  'munder',
  'munderover',
  'semantics',
])

export async function createVuePlugin(
  _options: ResolvedSlidevOptions,
  pluginOptions: SlidevPluginOptions,
): Promise<Plugin[]> {
  const {
    vue: vueOptions = {},
    vuejsx: vuejsxOptions = {},
  } = pluginOptions

  const VuePlugin = Vue({
    include: [RE_VUE_EXT, RE_VUE_QUERY_VUE, RE_VUE_QUERY_V, RE_MD_EXT, RE_MD_QUERY_VUE],
    exclude: [],
    ...vueOptions,
    template: {
      ...vueOptions?.template,
      compilerOptions: {
        ...vueOptions?.template?.compilerOptions,
        isCustomElement(tag) {
          return customElements.has(tag) || vueOptions?.template?.compilerOptions?.isCustomElement?.(tag)
        },
      },
    },
  })
  const VueJsxPlugin = createLazyVueJsxPlugin(vuejsxOptions)

  return [
    VueJsxPlugin,
    VuePlugin,
  ]
}

/**
 * `@vitejs/plugin-vue-jsx` imports Babel eagerly, which costs about a second on every start.
 * Mirror its config hook and load the real plugin only when a JSX/TSX module is transformed.
 */
function createLazyVueJsxPlugin(options: VueJSXPluginOptions): Plugin {
  const { include = RE_JSX_EXT, tsTransform } = options
  let resolvedConfig: ResolvedConfig
  let plugin: Promise<Plugin> | undefined

  function load() {
    return plugin ??= import('@vitejs/plugin-vue-jsx').then(async ({ default: VueJsx }) => {
      const real = VueJsx(options)
      const configResolved = real.configResolved
      await (typeof configResolved === 'function' ? configResolved : configResolved?.handler)?.call(undefined as any, resolvedConfig)
      return real
    })
  }

  return {
    name: 'vite:vue-jsx',
    config(config) {
      const parseDefine = (v: unknown) => {
        try {
          return typeof v === 'string' ? JSON.parse(v) : v
        }
        catch {
          return v
        }
      }
      const isRolldownVite = !!this && 'rolldownVersion' in this.meta
      return {
        [isRolldownVite ? 'oxc' : 'esbuild']: tsTransform === 'built-in' ? { exclude: RE_JS_EXT } : { include: RE_TS_EXT },
        define: {
          __VUE_OPTIONS_API__: parseDefine(config.define?.__VUE_OPTIONS_API__) ?? true,
          __VUE_PROD_DEVTOOLS__: parseDefine(config.define?.__VUE_PROD_DEVTOOLS__) ?? false,
          __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: parseDefine(config.define?.__VUE_PROD_HYDRATION_MISMATCH_DETAILS__) ?? false,
        },
        optimizeDeps: isRolldownVite ? { rolldownOptions: { transform: { jsx: 'preserve' } } } : {},
      }
    },
    configResolved(config) {
      resolvedConfig = config
    },
    async resolveId(id, importer, opts) {
      if (id !== '/__vue-jsx-ssr-register-helper')
        return
      const real = await load()
      const hook = real.resolveId
      return (typeof hook === 'function' ? hook : hook?.handler)?.call(this, id, importer, opts)
    },
    async load(id, opts) {
      if (id !== '/__vue-jsx-ssr-register-helper')
        return
      const real = await load()
      const hook = real.load
      return (typeof hook === 'function' ? hook : hook?.handler)?.call(this, id, opts)
    },
    transform: {
      order: tsTransform === 'built-in' ? 'pre' : undefined,
      async handler(code, id, opts) {
        // With a custom `include`, defer filtering to the real plugin.
        if (include === RE_JSX_EXT && !RE_JSX_ID.test(id))
          return
        const real = await load()
        const hook = real.transform
        return (typeof hook === 'function' ? hook : hook?.handler)?.call(this, code, id, opts)
      },
    },
  }
}
