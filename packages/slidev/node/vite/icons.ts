import type { ResolvedSlidevOptions, SlidevPluginOptions } from '@slidev/types'
import type { CustomIconLoader } from 'unplugin-icons'
import Icons from 'unplugin-icons/vite'
import { getIconCollections } from '../integrations/icons'

export function createIconsPlugin(
  options: ResolvedSlidevOptions,
  pluginOptions: SlidevPluginOptions,
) {
  return Icons({
    defaultClass: 'slidev-icon',
    collectionsNodeResolvePath: options.utils.iconsResolvePath,
    ...pluginOptions.icons,
    customCollections: {
      // The `@iconify/utils` loader accepts whole icon sets; unplugin-icons' types only list SVG loaders.
      ...getIconCollections(options.utils.iconsResolvePath) as unknown as Record<string, CustomIconLoader>,
      ...pluginOptions.icons?.customCollections,
    },
  })
}
