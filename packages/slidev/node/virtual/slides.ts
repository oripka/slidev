import type { VirtualModuleTemplate } from './types'

export const VIRTUAL_SLIDE_PREFIX = '/@slidev/slides/'
export const VIRTUAL_SLIDE_METADATA = '/@slidev/metadata'
export const VIRTUAL_SLIDE_NOTES = '/@slidev/notes'

export const templateSlides: VirtualModuleTemplate = {
  id: '/@slidev/slides',
  async getContent({ data, utils, mode }) {
    const layouts = await utils.getLayouts()
    const dev = mode === 'dev'
    // One line per slide. Loaders and async components are created from this
    // list at runtime, so the module stays small for decks with many slides.
    const statements = [
      `import { defineAsyncComponent, shallowRef } from 'vue'`,
      `import SlideError from '${layouts.error}'`,
      `import SlideLoading from '@slidev/client/internals/SlideLoading.vue'`,
      ...(dev
        ? [`import { metas } from '${VIRTUAL_SLIDE_METADATA}'`]
        : [
            ...data.slides.map((_, idx) => `import { meta as f${idx + 1} } from '${VIRTUAL_SLIDE_PREFIX}${idx + 1}/frontmatter'`),
            `const metas = [${data.slides.map((_, idx) => `f${idx + 1}`).join(',')}]`,
          ]),
      `const imports = [`,
      ...data.slides.map((_, idx) => `() => import('${VIRTUAL_SLIDE_PREFIX}${idx + 1}/md'),`),
      `]`,
      `const componentsCache = new Array(imports.length)`,
      `const data = imports.map((load, idx) => {`,
      // For some unknown reason, import error won't be caught by the error component. Catch it here.
      `  const loader = async () => {`,
      `    try { return componentsCache[idx] ??= await load() }`,
      `    catch (e) { console.error('slide failed to load', e); return SlideError }`,
      `  }`,
      `  let component`,
      `  return {`,
      `    no: idx + 1,`,
      `    meta: metas[idx],`,
      `    load: loader,`,
      // Created on first use: most slides of a large deck are never shown in a session
      `    get component() {`,
      `      return component ??= defineAsyncComponent({`,
      `        loader,`,
      `        delay: 300,`,
      `        loadingComponent: SlideLoading,`,
      `        errorComponent: SlideError,`,
      `        onError: e => console.error('Failed to load slide ' + (idx + 1), e),`,
      `      })`,
      `    },`,
      `  }`,
      `})`,
    ]
    return [
      ...statements,
      `if (import.meta.hot) {`,
      `  import.meta.hot.data.slides ??= shallowRef()`,
      `  import.meta.hot.data.slides.value = data`,
      `  import.meta.hot.dispose(() => componentsCache.length = 0)`,
      `  import.meta.hot.accept()`,
      `}`,
      `export const slides = import.meta.hot ? import.meta.hot.data.slides : shallowRef(data)`,
    ].join('\n')
  },
}
