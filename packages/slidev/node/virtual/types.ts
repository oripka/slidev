import type { Awaitable } from '@antfu/utils'
import type { ResolvedSlidevOptions } from '@slidev/types'
import type { Rollup } from 'vite'

export interface VirtualModuleTemplate {
  id: string
  getContent: (this: Rollup.PluginContext, options: ResolvedSlidevOptions) => Awaitable<string>
}
