import type { SlideRoute } from '@slidev/types'

export interface SlideModule {
  /** Position in the module list (0-based) */
  index: number
  /** Optional module number from frontmatter (`modulenum`) */
  num?: string
  name: string
  /** Set when the module has no explicit name: render this slide's title instead */
  titleNo?: number
  /** First and last slide number (1-based, inclusive) */
  start: number
  end: number
  slides: SlideRoute[]
}

/**
 * Frontmatter keys that name a module. `module` is the generic key,
 * `modulename` / `modulenum` are also recognized (inherited from `src:` imports).
 */
function moduleInfo(route: SlideRoute) {
  const fm = route.meta?.slide?.frontmatter ?? {}
  const name = fm.module ?? fm.modulename
  if (typeof name === 'string' && name.trim()) {
    const num = fm.modulenum != null ? String(fm.modulenum) : undefined
    return { key: `m:${num ?? ''}:${name}`, name: name.trim(), num }
  }
  // Fallback: every imported markdown file is a module
  const filepath = route.meta?.slide?.filepath ?? ''
  return { key: `f:${filepath}`, name: undefined as string | undefined, num: undefined }
}

const RE_HTML_TAG = /<[^>]*>/g
const RE_PATH_SEP = /[\\/]/
const RE_MD_EXT = /\.md$/
const RE_CHAPTER_LAYOUT = /section|cover|title|intro/i

const RE_TEMPLATE = /\{\{/
const RE_FILE_PREFIX = /^[\d._-]+/
const RE_FILE_SEP = /[-_]+/g

/** A slide title that can be rendered as-is (no Vue template expressions that may render empty) */
export function renderableTitle(route: SlideRoute) {
  const title = route.meta?.slide?.title?.trim()
  return title && !RE_TEMPLATE.test(title) ? title : undefined
}

export function fallbackName(route: SlideRoute) {
  const title = renderableTitle(route)
  if (title)
    return title.replace(RE_HTML_TAG, '').trim()
  const fmTitle = route.meta?.slide?.frontmatter?.title
  if (typeof fmTitle === 'string' && fmTitle.trim() && !RE_TEMPLATE.test(fmTitle))
    return fmTitle.trim()
  // "src/cysec/0-cover.md" -> "Cover"
  const file = (route.meta?.slide?.filepath ?? '').split(RE_PATH_SEP).pop()?.replace(RE_MD_EXT, '') ?? ''
  const pretty = file.replace(RE_FILE_PREFIX, '').replace(RE_FILE_SEP, ' ').trim()
  return pretty ? pretty[0].toUpperCase() + pretty.slice(1) : `Slide ${route.no}`
}

/**
 * Group consecutive slides into modules.
 */
export function getSlideModules(slides: SlideRoute[]): SlideModule[] {
  const modules: SlideModule[] = []
  let lastKey: string | undefined
  for (const route of slides) {
    const info = moduleInfo(route)
    const current = modules.at(-1)
    if (current && info.key === lastKey) {
      current.slides.push(route)
      current.end = route.no
      continue
    }
    lastKey = info.key
    modules.push({
      index: modules.length,
      num: info.num,
      name: info.name ?? fallbackName(route),
      titleNo: !info.name && renderableTitle(route) ? route.no : undefined,
      start: route.no,
      end: route.no,
      slides: [route],
    })
  }
  return modules
}

/**
 * Slides that open a chapter inside a module (section/cover layouts or level-1 titles),
 * rendered as sub-headings in the module overview.
 */
export function isChapterSlide(route: SlideRoute) {
  const layout = String(route.meta?.slide?.frontmatter?.layout ?? '')
  return RE_CHAPTER_LAYOUT.test(layout)
}
