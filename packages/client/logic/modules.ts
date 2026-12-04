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
  /** Named parts of the module, in order. Empty when the module has no parts. */
  submodules: SlideSubmodule[]
}

/** A named part of a module: slides sharing a `submodule` name, or the slides after a divider slide. */
export interface SlideSubmodule {
  /** Position in the module's part list (0-based) */
  index: number
  name: string
  /** Set when the name is the title of the divider slide: render this slide's title instead */
  titleNo?: number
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

const RE_DIVIDER_LAYOUT = /^(?:subchapter|subsection|section|ws-section)$/i

/**
 * What names the part a slide opens or belongs to: `submodule` / `submodulename`
 * in the frontmatter (inherited from `src:` imports), a divider slide
 * (`layout: subchapter`), which names the slides that follow it, or `part: Name`
 * on a content slide, which opens a part there without a divider.
 */
function submoduleName(route: SlideRoute) {
  const fm = route.meta?.slide?.frontmatter ?? {}
  const name = fm.submodule ?? fm.submodulename
  return typeof name === 'string' && name.trim() ? name.trim() : undefined
}

/** `part: Name` on a slide opens a part at that slide, without a divider slide */
function partName(route: SlideRoute) {
  const name = route.meta?.slide?.frontmatter?.part
  return typeof name === 'string' && name.trim() ? name.trim() : undefined
}

export function isDividerSlide(route: SlideRoute) {
  return RE_DIVIDER_LAYOUT.test(String(route.meta?.slide?.frontmatter?.layout ?? ''))
}

/**
 * Split the slides of one module into its named parts. Slides before the first
 * part stay outside (they belong to the module itself). A module needs two parts,
 * or one explicitly named part, to count as divided.
 */
export function getSubmodules(slides: SlideRoute[]): SlideSubmodule[] {
  const parts: SlideSubmodule[] = []
  let key: string | undefined
  let explicit = false
  for (const route of slides) {
    const named = submoduleName(route)
    // A divider inside an explicitly named part does not split it again
    const part = named ? undefined : partName(route)
    const divider = !named && (!!part || (isDividerSlide(route) && route.no !== slides[0].no))
    const next = named ? `n:${named}` : divider ? `d:${route.no}` : key?.startsWith('n:') ? undefined : key
    if (next !== key && next) {
      explicit ||= !!named || !!part
      parts.push({
        index: parts.length,
        name: named ?? part ?? fallbackName(route),
        titleNo: !named && !part && renderableTitle(route) ? route.no : undefined,
        start: route.no,
        end: route.no,
        slides: [],
      })
    }
    key = next
    const current = key ? parts.at(-1) : undefined
    if (current) {
      current.slides.push(route)
      current.end = route.no
    }
  }
  return explicit || parts.length > 1 ? parts : []
}

/** Module and part of a slide number */
export function findSlidePlace(modules: SlideModule[], no: number) {
  const module = modules.find(m => no >= m.start && no <= m.end)
  const submodule = module?.submodules.find(p => no >= p.start && no <= p.end)
  return { module, submodule }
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
      submodules: [],
    })
  }
  for (const m of modules)
    m.submodules = getSubmodules(m.slides)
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
