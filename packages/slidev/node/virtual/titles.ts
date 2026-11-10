import type { VirtualModuleTemplate } from './types'

const PLAIN_CHARS = String.raw`[\p{L}\p{N} ,;()/+?!%’‘‚“”„«»…®·–—-]`

/**
 * A title that Markdown renders as the same text in one paragraph: it starts
 * with a letter or number, has no list marker and no character that Markdown,
 * HTML, Vue, linkify or the typographer would act on.
 */
const RE_PLAIN_TITLE = new RegExp(
  String.raw`^(?!\d+[.)])(?!.*(?:--|\+-|\((?:[crp]|tm)\)|[?!,]{2}))[\p{L}\p{N}]${PLAIN_CHARS}*(?:(?:: |& )${PLAIN_CHARS}*)*:?$`,
  'iu',
)

export function isPlainTitle(title: unknown): title is string {
  return typeof title === 'string' && RE_PLAIN_TITLE.test(title.trim())
}

// One template branch per slide makes the title renderer the most expensive
// module of a large deck to compile, again after every slide edit. Plain titles
// are looked up in this module instead; only titles with markup keep a branch.
export const templateTitles: VirtualModuleTemplate = {
  id: '/@slidev/titles',
  getContent({ data }) {
    const plain: Record<number, string> = {}
    data.slides.forEach(({ title }, i) => {
      if (isPlainTitle(title))
        plain[i + 1] = title.trim()
    })
    return `export const plain = ${JSON.stringify(plain)}`
  },
}

export const templateTitleRendererMd: VirtualModuleTemplate = {
  id: '/@slidev/title-renderer.md',
  getContent({ data }) {
    const lines = [`<p v-if="plain[no] !== undefined">{{ plain[no] }}</p>`]
    data.slides.forEach(({ title }, i) => {
      if (!isPlainTitle(title))
        lines.push(`<template v-else-if="no === ${i + 1}">\n\n${title}\n\n</template>`)
    })

    lines.push(
      `<script setup lang="ts">`,
      `import { useSlideContext } from '@slidev/client/context.ts'`,
      `import { computed } from 'vue'`,
      `import { plain } from '${templateTitles.id}'`,
      `const props = defineProps<{ no?: number | string }>()`,
      `const { $page } = useSlideContext()`,
      `const no = computed(() => +(props.no ?? $page.value))`,
      `</script>`,
    )

    return lines.join('\n')
  },
}

export const templateTitleRenderer: VirtualModuleTemplate = {
  id: '/@slidev/title-renderer',
  async getContent() {
    return 'export { default } from "/@slidev/title-renderer.md"'
  },
}
