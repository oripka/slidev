import type { SlideInfo, SlideRoute } from '@slidev/types'
import { reactive, shallowReactive } from 'vue'

export function updateSlideMetadata(meta: SlideRoute['meta'], info: SlideInfo) {
  const frontmatter = meta.slide.frontmatter
  for (const key of Object.keys(frontmatter)) {
    if (!(key in info.frontmatter))
      delete frontmatter[key]
  }
  Object.assign(frontmatter, info.frontmatter)
  Object.assign(meta.slide, info, { frontmatter })
}

export function createSlideMetadata(info: SlideInfo): SlideRoute['meta'] {
  const frontmatter = reactive(info.frontmatter)
  return shallowReactive({
    get layout() { return frontmatter.layout },
    get transition() { return frontmatter.transition },
    get class() { return frontmatter.class },
    get clicks() { return frontmatter.clicks },
    get name() { return frontmatter.name },
    get preload() { return frontmatter.preload },
    slide: shallowReactive({ ...info, frontmatter }),
    __clicksContext: null,
    __preloaded: false,
  }) as unknown as SlideRoute['meta']
}
