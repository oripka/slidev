import type { ResolvedSlidevOptions } from '@slidev/types'
import type { ShikiTransformer } from 'shiki'
import { fromAsyncCodeToHtml } from '@shikijs/markdown-it/async'

const RE_TWOSLASH_TRIGGER = /\btwoslash\b/

export default async function MarkdownItShiki({ data: { config }, mode, utils: { shiki, shikiOptions } }: ResolvedSlidevOptions) {
  async function loadTwoslashTransformer() {
    const [, , { transformerTwoslash }] = await Promise.all([
      // trigger shiki to load the langs
      shiki.codeToHast('', { lang: 'js', ...shikiOptions }),
      shiki.codeToHast('', { lang: 'ts', ...shikiOptions }),

      import('@shikijs/vitepress-twoslash'),
    ])
    return transformerTwoslash({
      explicitTrigger: true,
      twoslashOptions: {
        handbookOptions: {
          noErrorValidation: true,
        },
      },
    })
  }

  // Twoslash pulls in TypeScript and the Vue language tools; load it only once a block asks for it.
  const twoslashEnabled = config.twoslash === true || config.twoslash === mode
  let twoslashTransformer: Promise<ShikiTransformer> | undefined

  const slidevTransformer: ShikiTransformer = {
    pre(pre) {
      this.addClassToHast(pre, 'slidev-code')
      delete pre.properties.tabindex
    },
  }

  const codeToHtml: typeof shiki.codeToHtml = async (code, options) => {
    const raw = (options.meta as { __raw?: string } | undefined)?.__raw
    if (!twoslashEnabled || !raw || !RE_TWOSLASH_TRIGGER.test(raw))
      return shiki.codeToHtml(code, options)
    twoslashTransformer ??= loadTwoslashTransformer()
    const transformers = [...options.transformers || []]
    transformers.splice(transformers.indexOf(slidevTransformer), 0, await twoslashTransformer)
    return shiki.codeToHtml(code, { ...options, transformers })
  }

  return fromAsyncCodeToHtml(codeToHtml, {
    ...shikiOptions,
    transformers: [
      ...shikiOptions.transformers || [],
      slidevTransformer,
    ],
  })
}
