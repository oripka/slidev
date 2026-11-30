import type { ResolvedSlidevOptions } from '@slidev/types'
import type { ShikiTransformer } from 'shiki'
import { fromAsyncCodeToHtml } from '@shikijs/markdown-it/async'

export default async function MarkdownItShiki({ utils: { shiki, shikiOptions } }: ResolvedSlidevOptions) {
  const slidevTransformer: ShikiTransformer = {
    pre(pre) {
      this.addClassToHast(pre, 'slidev-code')
      delete pre.properties.tabindex
    },
  }

  return fromAsyncCodeToHtml((code, options) => shiki.codeToHtml(code, options), {
    ...shikiOptions,
    transformers: [
      ...shikiOptions.transformers || [],
      slidevTransformer,
    ],
  })
}
