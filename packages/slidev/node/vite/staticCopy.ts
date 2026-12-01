import type { ResolvedSlidevOptions, SlidevPluginOptions } from '@slidev/types'
import type { Plugin, ResolvedConfig } from 'vite'
import { existsSync } from 'node:fs'
import { cp } from 'node:fs/promises'
import { join, resolve } from 'node:path'

/**
 * On `slidev build`, copy the `public/` folders of the theme and addons into `<outDir>/theme`
 * (what vite-plugin-static-copy did before).
 */
export async function createStaticCopyPlugin(
  { themeRoots, addonRoots }: ResolvedSlidevOptions,
  _pluginOptions: SlidevPluginOptions,
): Promise<Plugin | undefined> {
  const publicDirs = [...themeRoots, ...addonRoots].map(i => join(i, 'public')).filter(existsSync)
  if (!publicDirs.length)
    return
  let config: ResolvedConfig
  return {
    name: 'slidev:static-copy',
    apply: 'build',
    configResolved(resolved) {
      config = resolved
    },
    async writeBundle() {
      const dest = join(resolve(config.root, config.build.outDir), 'theme')
      for (const dir of publicDirs)
        await cp(dir, dest, { recursive: true, force: true })
    },
  }
}
