import type { ResolvedSlidevOptions, SlideInfo, SlidePatch, SlidevData, SlidevServerOptions, SourceSlideInfo } from '@slidev/types'
import type { Rollup } from 'vite'
import type { ModuleNode, Plugin, ViteDevServer } from 'vite'
import { Buffer } from 'node:buffer'
import fs from 'node:fs/promises'
import path from 'node:path'
import { notNullish, range } from '@antfu/utils'
import * as parser from '@slidev/parser/fs'
import equal from 'fast-deep-equal'
import MarkdownExit from 'markdown-exit'
import YAML from 'yaml'
import { createDataUtils } from '../options'
import MarkdownItKatex from '../syntax/katex'
import markdownItLink from '../syntax/link'
import { getBodyJson, updateFrontmatterPatch } from '../utils'
import { templates } from '../virtual'
import { templateConfigs } from '../virtual/configs'
import { templateSlides, VIRTUAL_SLIDE_METADATA, VIRTUAL_SLIDE_NOTES, VIRTUAL_SLIDE_PREFIX } from '../virtual/slides'
import { templateTitleRendererMd, templateTitles } from '../virtual/titles'
import { regexSlideFacadeId, regexSlideReqPath, regexSlideSourceId } from './common'

const RE_WORD_CHARS_ONLY = /^[\w-]+$/
const RE_INSERT_SLIDE_REQ_PATH = /^\/__slidev\/slides\/(\d+)\/insert-after(?:\?.*)?$/
const RE_DELETE_SLIDE_REQ_PATH = /^\/__slidev\/slides\/(\d+)\/delete(?:\?.*)?$/
const RE_MOVE_SLIDE_REQ_PATH = /^\/__slidev\/slides\/(\d+)\/move(?:\?.*)?$/
const RE_DATA_URL_IMAGE = /^data:(image\/(?:png|jpe?g|gif|webp|avif|svg\+xml));base64,([\s\S]+)$/
const RE_LINE_BREAK = /\r?\n/
const RE_TRAILING_SPACE = /\s+$/

interface InsertSlideBody {
  title?: string
  image?: string
  imageDataUrl?: string
}

const imageExtensions: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
}

function slugifySlideAssetName(input: string) {
  const slug = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
  return slug || 'slide-image'
}

function escapeMarkdownImageText(input: string) {
  return input.replace(/[[\]\\`*_{}<>]/g, '\\$&')
}

function trimString(value: unknown) {
  return typeof value === 'string' ? value.trim() : ''
}

async function saveInsertedSlideImage(userRoot: string, body: InsertSlideBody) {
  if (body.image?.trim())
    return body.image.trim()

  if (!body.imageDataUrl)
    return ''

  const match = body.imageDataUrl.match(RE_DATA_URL_IMAGE)
  if (!match)
    throw new Error('Unsupported image data URL')

  const [, mime, base64] = match
  const ext = imageExtensions[mime]
  if (!ext)
    throw new Error(`Unsupported image type: ${mime}`)

  const dir = path.join(userRoot, 'public', 'slidev-assets')
  await fs.mkdir(dir, { recursive: true })

  const filename = `${Date.now()}-${slugifySlideAssetName(body.title || 'slide-image')}.${ext}`
  await fs.writeFile(path.join(dir, filename), Buffer.from(base64, 'base64'))
  return `/slidev-assets/${filename}`
}

function createInsertedImageSlide(title: string, image: string) {
  const lines = [
    '---',
    'layout: default',
  ]

  if (title)
    lines.push(`title: ${JSON.stringify(title)}`)

  if (image) {
    lines.push(
      'dragPos:',
      '  image: 80,105,820,400',
    )
  }

  lines.push('---', '')

  if (title)
    lines.push(`# ${escapeMarkdownImageText(title)}`, '')

  if (image) {
    lines.push(
      '<VDrag pos="image">',
      `  <img :src='${JSON.stringify(image)}' class="w-full h-full object-contain" />`,
      '</VDrag>',
      '',
    )
  }
  else if (!title) {
    lines.push('# New Slide', '')
  }

  return lines.join('\n').trimEnd()
}

async function deleteGeneratedSlideAssets(userRoot: string, images: string[] = []) {
  const deleted: string[] = []
  await Promise.all(images.map(async (image) => {
    if (!image.startsWith('/slidev-assets/'))
      return
    const relativePath = image.slice(1)
    if (relativePath.includes('..'))
      return

    const filepath = path.join(userRoot, 'public', relativePath)
    await fs.rm(filepath, { force: true })
    deleted.push(image)
  }))
  return deleted
}

function deleteSlideFromMarkdown(raw: string, start: number, end: number) {
  const lines = raw.split(RE_LINE_BREAK)
  lines.splice(start, end - start)
  return `${lines.join('\n').replace(RE_TRAILING_SPACE, '')}\n`
}

export function createSlidesLoader(
  options: ResolvedSlidevOptions,
  serverOptions: SlidevServerOptions,
): Plugin {
  const { data, mode, utils, withoutNotes } = options

  const notesMd = MarkdownExit({ html: true })
  notesMd.use(markdownItLink)
  if (data.features.katex)
    notesMd.use(MarkdownItKatex, utils.katexOptions)

  const hmrSlidesIndexes = new Set<number>()
  let server: ViteDevServer | undefined
  let skipHmr: { filePath: string, fileContent: string } | null = null

  interface ResolvedSourceIds {
    md: string[]
    frontmatter: string[]
  }
  let sourceIds = resolveSourceIds(data)

  function resolveSourceIds(data: SlidevData) {
    const ids: ResolvedSourceIds = {
      md: [],
      frontmatter: [],
    }
    for (const type of ['md', 'frontmatter'] as const) {
      for (let i = 0; i < data.slides.length; i++) {
        ids[type].push(`${data.slides[i].source.filepath}__slidev_${i + 1}.${type}`)
      }
    }
    return ids
  }

  function updateServerWatcher() {
    if (!server)
      return
    server.watcher.add(Object.keys(data.watchFiles))
  }

  function getFrontmatter(pageNo: number) {
    return {
      ...(data.headmatter?.defaults as object || {}),
      ...(data.slides[pageNo]?.frontmatter || {}),
    }
  }

  // The slide index is loaded on every page start. Speaker notes are most of
  // its weight in a large deck and no slide needs them to render, so the index
  // can leave them out (`notes: false`); they follow in VIRTUAL_SLIDE_NOTES.
  function compactMetadata(slide: SlideInfo, idx: number, defaults = data.headmatter.defaults, notes = true) {
    return {
      ...(notes ? withRenderedNote(slide) : { ...slide, note: undefined, noteHTML: undefined }),
      raw: '',
      content: '',
      frontmatterRaw: '',
      source: undefined,
      importChain: undefined,
      frontmatter: { ...(defaults as object || {}), ...slide.frontmatter },
      filepath: slide.source.filepath,
      start: slide.source.start,
      id: idx,
      no: idx + 1,
    }
  }

  return {
    name: 'slidev:loader',
    enforce: 'pre',

    configureServer(_server) {
      server = _server
      updateServerWatcher()

      server.middlewares.use(async (req, res, next) => {
        const insertMatch = req.url?.match(RE_INSERT_SLIDE_REQ_PATH)
        if (insertMatch && req.method === 'POST') {
          const [, no] = insertMatch
          const idx = Number.parseInt(no) - 1
          const current = data.slides[idx]?.source
          if (!current) {
            res.statusCode = 404
            res.setHeader('Content-Type', 'application/json')
            res.write(JSON.stringify({ error: 'Slide not found' }))
            return res.end()
          }

          try {
            const body: InsertSlideBody = await getBodyJson(req)
            const image = await saveInsertedSlideImage(options.userRoot, body)
            const title = trimString(body.title)
            const insertedSlide = createInsertedImageSlide(title, image)
            const markdown = data.markdownFiles[current.filepath]
            const lines = markdown.raw.split(RE_LINE_BREAK)
            if (current.end < lines.length) {
              const [, ...insertedSlideBody] = insertedSlide.split('\n')
              lines.splice(current.end + 1, 0, insertedSlideBody.join('\n'), '---')
            }
            else {
              lines.splice(current.end, 0, insertedSlide)
            }
            await fs.writeFile(current.filepath, `${lines.join('\n').replace(RE_TRAILING_SPACE, '')}\n`, 'utf-8')

            res.statusCode = 200
            res.setHeader('Content-Type', 'application/json')
            res.write(JSON.stringify({ no: idx + 2, image }))
            return res.end()
          }
          catch (error) {
            res.statusCode = 400
            res.setHeader('Content-Type', 'application/json')
            res.write(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }))
            return res.end()
          }
        }

        // Move a slide before or after another one (the overview's drag and drop). The slide's whole
        // source block (frontmatter, content, notes) leaves its file and goes in next to the target,
        // also into another `src:` file. Only the files it leaves and enters are written; the parser
        // writes every other slide back from its own raw text.
        const moveMatch = req.url?.match(RE_MOVE_SLIDE_REQ_PATH)
        if (moveMatch && req.method === 'POST') {
          const sendJson = (status: number, body: unknown) => {
            res.statusCode = status
            res.setHeader('Content-Type', 'application/json')
            res.write(JSON.stringify(body))
            return res.end()
          }
          try {
            const body: { to?: number, place?: 'before' | 'after' } = await getBodyJson(req)
            const fromNo = Number.parseInt(moveMatch[1])
            const toNo = Number(body.to)
            const place = body.place === 'after' ? 'after' : 'before'
            const moving = data.slides[fromNo - 1]?.source
            const target = data.slides[toNo - 1]?.source
            if (!moving || !target)
              return sendJson(404, { error: 'Slide not found' })
            if (moving === target)
              return sendJson(200, { no: fromNo, unchanged: true })
            const entry = options.entry
            if (moving.filepath === entry && moving.index === 0)
              return sendJson(400, { error: 'The first slide holds the deck settings and cannot be moved' })
            if (target.filepath === entry && target.index === 0 && place === 'before')
              return sendJson(400, { error: 'Nothing can go before the first slide' })

            const fromFile = data.markdownFiles[moving.filepath]
            const toFile = data.markdownFiles[target.filepath]
            if (!fromFile || !toFile)
              return sendJson(404, { error: 'Slide file not found' })
            // Moving the last slide out of a `src:` file empties it: the `src:` include that
            // pulls the file in goes as well, and the empty file is removed (git keeps it).
            let emptiedInclude: SourceSlideInfo | undefined
            if (fromFile !== toFile && fromFile.slides.length === 1) {
              const chain = data.slides[fromNo - 1]?.importChain ?? []
              emptiedInclude = chain[chain.length - 1]
              const src = String(emptiedInclude?.frontmatter.src ?? '')
              const importerFile = emptiedInclude && data.markdownFiles[emptiedInclude.filepath]
              const otherImports = Object.values(data.markdownFiles).some(md => md.slides.some(s =>
                s !== emptiedInclude && s.frontmatter.src
                && path.resolve(path.dirname(s.filepath), String(s.frontmatter.src).split('#')[0]) === path.resolve(moving.filepath)))
              if (!emptiedInclude || !importerFile || src.includes('#') || otherImports || emptiedInclude.content.trim() || emptiedInclude.note?.trim())
                return sendJson(400, { error: `${path.basename(moving.filepath)} would be left empty` })
            }

            const fromIdx = fromFile.slides.indexOf(moving)
            if (fromIdx < 0)
              return sendJson(409, { error: 'Slide list is out of date, reload and try again' })
            fromFile.slides.splice(fromIdx, 1)
            const targetIdx = toFile.slides.indexOf(target)
            if (targetIdx < 0) {
              fromFile.slides.splice(fromIdx, 0, moving)
              return sendJson(409, { error: 'Slide list is out of date, reload and try again' })
            }
            toFile.slides.splice(targetIdx + (place === 'after' ? 1 : 0), 0, moving)
            moving.filepath = toFile.filepath

            if (emptiedInclude) {
              const importerFile = data.markdownFiles[emptiedInclude.filepath]
              importerFile.slides.splice(importerFile.slides.indexOf(emptiedInclude), 1)
              await parser.save(toFile)
              if (importerFile !== toFile)
                await parser.save(importerFile)
              await fs.unlink(fromFile.filepath)
            }
            else {
              await parser.save(toFile)
              if (fromFile !== toFile)
                await parser.save(fromFile)
            }

            // Load the deck again now, so the page the overview reloads into already has the new
            // order; the watcher's own update then finds nothing left to send.
            const newData = await serverOptions.loadData?.({})
            if (newData) {
              Object.assign(data, newData)
              Object.assign(utils, createDataUtils(options))
              sourceIds = resolveSourceIds(data)
              updateServerWatcher()
            }
            server?.moduleGraph.invalidateAll()

            const newNo = place === 'after'
              ? (fromNo < toNo ? toNo : toNo + 1)
              : (fromNo < toNo ? toNo - 1 : toNo)
            return sendJson(200, { no: newNo })
          }
          catch (error) {
            return sendJson(400, { error: error instanceof Error ? error.message : String(error) })
          }
        }

        const deleteMatch = req.url?.match(RE_DELETE_SLIDE_REQ_PATH)
        if (deleteMatch && req.method === 'DELETE') {
          const [, no] = deleteMatch
          const idx = Number.parseInt(no) - 1
          const slide = data.slides[idx]
          const current = slide?.source
          if (!current) {
            res.statusCode = 404
            res.setHeader('Content-Type', 'application/json')
            res.write(JSON.stringify({ error: 'Slide not found' }))
            return res.end()
          }

          try {
            const markdown = data.markdownFiles[current.filepath]
            const fileContent = deleteSlideFromMarkdown(markdown.raw, current.start, current.end)
            const deletedAssets = await deleteGeneratedSlideAssets(options.userRoot, current.images || slide.images)
            await fs.writeFile(current.filepath, fileContent, 'utf-8')

            res.statusCode = 200
            res.setHeader('Content-Type', 'application/json')
            res.write(JSON.stringify({
              no: Math.max(1, Math.min(idx + 1, data.slides.length - 1)),
              deletedAssets,
            }))
            return res.end()
          }
          catch (error) {
            res.statusCode = 400
            res.setHeader('Content-Type', 'application/json')
            res.write(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }))
            return res.end()
          }
        }

        const match = req.url?.match(regexSlideReqPath)
        if (!match)
          return next()

        const [, no] = match
        const idx = Number.parseInt(no) - 1
        const targetSlide = data.slides[idx]
        if (!targetSlide) {
          res.statusCode = 404
          return res.end()
        }

        if (req.method === 'GET') {
          res.write(JSON.stringify(withRenderedNote(targetSlide)))
          return res.end()
        }
        else if (req.method === 'POST') {
          const body: SlidePatch = await getBodyJson(req)
          const slide = targetSlide

          if (body.content && body.content !== slide.source.content)
            hmrSlidesIndexes.add(idx)

          if (body.content)
            slide.content = slide.source.content = body.content
          if (body.frontmatterRaw != null) {
            if (body.frontmatterRaw.trim() === '') {
              slide.source.frontmatterDoc = slide.source.frontmatterStyle = undefined
            }
            else {
              const parsed = YAML.parseDocument(body.frontmatterRaw)
              if (parsed.errors.length)
                console.error('ERROR when saving frontmatter', parsed.errors)
              else
                slide.source.frontmatterDoc = parsed
            }
          }
          if (body.note)
            slide.note = slide.source.note = body.note
          if (body.frontmatter) {
            updateFrontmatterPatch(slide.source, body.frontmatter)
            Object.assign(slide.frontmatter, body.frontmatter)
          }

          parser.prettifySlide(slide.source)
          const fileContent = await parser.save(data.markdownFiles[slide.source.filepath])
          if (body.skipHmr) {
            skipHmr = {
              filePath: slide.source.filepath,
              fileContent,
            }
            // A slide nobody has opened yet has no module to invalidate
            const invalidate = (id: string) => {
              const mod = server?.moduleGraph.getModuleById(id)
              if (mod)
                server!.moduleGraph.invalidateModule(mod)
            }
            invalidate(sourceIds.md[idx])
            if (body.frontmatter)
              invalidate(sourceIds.frontmatter[idx])
          }

          res.statusCode = 200
          res.write(JSON.stringify(withRenderedNote(slide)))
          return res.end()
        }

        next()
      })
    },

    async handleHotUpdate(ctx) {
      const forceChangedSlides = data.watchFiles[ctx.file]
      if (!forceChangedSlides)
        return

      for (const index of forceChangedSlides) {
        hmrSlidesIndexes.add(index)
      }

      const newData = await serverOptions.loadData?.({
        [ctx.file]: await ctx.read(),
      })

      if (!newData)
        return []

      if (skipHmr && newData.markdownFiles[skipHmr.filePath]?.raw === skipHmr.fileContent) {
        skipHmr = null
        return []
      }

      const moduleIds = new Set<string>()

      const newSourceIds = resolveSourceIds(newData)
      for (const type of ['md', 'frontmatter'] as const) {
        const old = sourceIds[type]
        const newIds = newSourceIds[type]
        for (let i = 0; i < newIds.length; i++) {
          if (old[i] !== newIds[i]) {
            moduleIds.add(`${VIRTUAL_SLIDE_PREFIX}${i + 1}/${type}`)
          }
        }
      }
      sourceIds = newSourceIds

      if (data.slides.length !== newData.slides.length) {
        moduleIds.add(templateSlides.id)
        moduleIds.add(VIRTUAL_SLIDE_METADATA)
      }

      if (!equal(data.headmatter.defaults, newData.headmatter.defaults)) {
        moduleIds.add(templateSlides.id)
        moduleIds.add(VIRTUAL_SLIDE_METADATA)
        range(data.slides.length).map(i => hmrSlidesIndexes.add(i))
      }

      if (!equal(data.config, newData.config))
        moduleIds.add(templateConfigs.id)

      if (!equal(data.features, newData.features)) {
        setTimeout(() => {
          ctx.server.hot.send({ type: 'full-reload' })
        }, 1)
      }

      const length = Math.min(data.slides.length, newData.slides.length)

      for (let i = 0; i < length; i++) {
        const a = data.slides[i]
        const b = newData.slides[i]

        if (
          !hmrSlidesIndexes.has(i)
          && a.content.trim() === b.content.trim()
          && trimString(a.title) === trimString(b.title)
          && equal(a.frontmatter, b.frontmatter)
        ) {
          if (a.note !== b.note) {
            ctx.server.hot.send(
              'slidev:update-note',
              {
                no: i + 1,
                note: b!.note || '',
                noteHTML: renderNote(b!.note || ''),
              },
            )
          }
          continue
        }

        ctx.server.hot.send(
          'slidev:update-slide',
          {
            no: i + 1,
            data: withRenderedNote(newData.slides[i]),
            metadata: compactMetadata(newData.slides[i], i, newData.headmatter.defaults),
          },
        )
        hmrSlidesIndexes.add(i)
      }

      Object.assign(data, newData)
      Object.assign(utils, createDataUtils(options))

      // Keep future page loads fresh without re-sending the entire index for a
      // single-slide edit. Existing tabs receive the targeted events above.
      for (const id of [VIRTUAL_SLIDE_METADATA, VIRTUAL_SLIDE_NOTES]) {
        const module = ctx.server.moduleGraph.getModuleById(id)
        if (module)
          ctx.server.moduleGraph.invalidateModule(module)
      }

      if (hmrSlidesIndexes.size > 0) {
        moduleIds.add(templateTitleRendererMd.id)
        moduleIds.add(templateTitles.id)
      }

      for (const idx of hmrSlidesIndexes) {
        moduleIds.add(sourceIds.frontmatter[idx])
      }

      const reloadBeforeOthers: ModuleNode[] = []
      const vueModules: ModuleNode[] = []
      for (const idx of hmrSlidesIndexes) {
        const main = ctx.server.moduleGraph.getModuleById(sourceIds.md[idx])
        if (main) {
          const styles = [...main.clientImportedModules].filter(m => m.id?.includes(`&type=style`))
          if (styles.length) {
            // `pluginVue.transform(mainModule)` must be called before `pluginVue.load(styleModule)`
            // to refresh the internal descriptor cache of `@vitejs/plugin-vue`
            reloadBeforeOthers.push(main)
            vueModules.push(...styles)
          }
          else {
            vueModules.push(main)
          }
        }
      }

      hmrSlidesIndexes.clear()

      await Promise.all(reloadBeforeOthers.map(m => ctx.server.reloadModule(m)))

      const moduleEntries = [
        ...vueModules,
        ...Array.from(moduleIds).map(id => ctx.server.moduleGraph.getModuleById(id)),
      ]
        .filter(notNullish)
        .filter(i => !i.id?.startsWith('/@id/@vite-icons'))

      updateServerWatcher()

      return moduleEntries
    },

    resolveId: {
      order: 'pre',
      handler(id) {
        if (id.startsWith('/@slidev/') || id.includes('__slidev_'))
          return id
        return null
      },
    },

    async load(id): Promise<Rollup.LoadResult> {
      if (id === VIRTUAL_SLIDE_METADATA) {
        const code = [
          `import { createSlideMetadata, updateSlideMetadata } from '@slidev/client/logic/slide-metadata.ts'`,
          `export const seeds = ${JSON.stringify(data.slides.map((slide, idx) => compactMetadata(slide, idx, undefined, false)))}`,
          'export const metas = seeds.map(createSlideMetadata)',
          'if (import.meta.hot) {',
          '  import.meta.hot.on("slidev:update-slide", ({ no, metadata }) => {',
          '    if (metadata && metas[no - 1]) updateSlideMetadata(metas[no - 1], metadata)',
          '  })',
          '  import.meta.hot.on("slidev:update-note", ({ no, note, noteHTML }) => {',
          '    if (metas[no - 1]) Object.assign(metas[no - 1].slide, { note, noteHTML })',
          '  })',
          // Structural edits already replace the route index. Reload the page
          // to avoid retaining old route objects after renumbering slides.
          '  import.meta.hot.accept(() => location.reload())',
          '}',
        ].join('\n')
        return { code, map: { mappings: '' } }
      }
      if (id === VIRTUAL_SLIDE_NOTES) {
        // [note, noteHTML] per slide, for the views that show the notes of
        // slides that are not loaded (notes, overview, print, handout).
        const notes = mode === 'dev'
          ? data.slides.map(slide => [withoutNotes ? '' : slide.note ?? '', renderNote(slide.note)])
          : []
        return { code: `export const notes = ${JSON.stringify(notes)}`, map: { mappings: '' } }
      }
      const template = templates.find(i => i.id === id)
      if (template) {
        return {
          code: await template.getContent.call(this, options),
          map: { mappings: '' },
        }
      }

      const matchFacade = id.match(regexSlideFacadeId)
      if (matchFacade) {
        const [, no, type] = matchFacade
        const idx = +no - 1
        const sourceId = JSON.stringify(sourceIds[type as 'md' | 'frontmatter'][idx])
        return [
          `export * from ${sourceId}`,
          `export { default } from ${sourceId}`,
        ].join('\n')
      }

      const matchSource = id.match(regexSlideSourceId)
      if (matchSource) {
        const [, no, type] = matchSource
        const idx = +no - 1
        const slide = data.slides[idx]
        if (!slide)
          return

        if (type === 'md') {
          return {
            code: slide.content,
            map: { mappings: '' },
          }
        }
        else if (type === 'frontmatter') {
          const slideBase = {
            ...withRenderedNote(slide),
            frontmatter: undefined,
            source: undefined,
            importChain: undefined,
            // remove raw content in build, optimize the bundle size
            ...(mode === 'build' ? { raw: '', content: '', note: '' } : {}),
          }
          const fontmatter = getFrontmatter(idx)

          if (mode === 'dev') {
            return {
              code: [
                '// @unocss-include',
                `import { metas } from '${VIRTUAL_SLIDE_METADATA}'`,
                `import { updateSlideMetadata } from '@slidev/client/logic/slide-metadata.ts'`,
                `export const frontmatterData = ${JSON.stringify(fontmatter)}`,
                `export const meta = metas[${idx}]`,
                // Notes and raw source are prose, not class names: keep them
                // out of the UnoCSS token set (the slide itself is extracted).
                '// @unocss-skip-start',
                `updateSlideMetadata(meta, ${JSON.stringify({ ...slideBase, frontmatter: fontmatter, filepath: slide.source.filepath, start: slide.source.start, id: idx, no: +no })})`,
                '// @unocss-skip-end',
                'export const frontmatter = meta.slide.frontmatter',
                'export default frontmatter',
                'if (import.meta.hot) import.meta.hot.accept()',
              ].join('\n'),
              map: { mappings: '' },
            }
          }

          return {
            code: [
              '// @unocss-include',
              'import { computed, reactive, shallowReactive } from "vue"',
              `export const frontmatterData = ${JSON.stringify(fontmatter)}`,
              // handle HMR, update frontmatter with update
              'if (import.meta.hot) {',
              '  import.meta.hot.data.frontmatter ??= reactive(frontmatterData)',
              '  import.meta.hot.accept(({ frontmatterData: update }) => {',
              '    const frontmatter = import.meta.hot.data.frontmatter',
              '    Object.keys(frontmatter).forEach(key => {',
              '      if (!(key in update)) delete frontmatter[key]',
              '    })',
              '    Object.assign(frontmatter, update)',
              '  })',
              '}',
              'export const frontmatter = import.meta.hot ? import.meta.hot.data.frontmatter : reactive(frontmatterData)',
              'export default frontmatter',
              'export const meta = shallowReactive({',
              '  get layout(){ return frontmatter.layout },',
              '  get transition(){ return frontmatter.transition },',
              '  get class(){ return frontmatter.class },',
              '  get clicks(){ return frontmatter.clicks },',
              '  get name(){ return frontmatter.name },',
              '  get preload(){ return frontmatter.preload },',
              // No need to be reactive, as it's only used once after reload
              '  slide: {',
              `    ...(${JSON.stringify(slideBase)}),`,
              `    frontmatter,`,
              '    filepath: "",',
              `    start: ${JSON.stringify(slide.source.start)},`,
              `    id: ${idx},`,
              `    no: ${no},`,
              '  },',
              '  __clicksContext: null,',
              '  __preloaded: false,',
              '})',
            ].join('\n'),
            map: { mappings: '' },
          }
        }
      }

      // Entry files, shouldn't be processed by MarkdownIt
      if (data.markdownFiles[id])
        return ''
    },
  }

  function renderNote(text: string = '') {
    if (withoutNotes)
      return ''

    let clickCount = 0
    const notesAutoRuby: Record<string, string | undefined> = (data.headmatter as any).notesAutoRuby || {}

    // Apply [click] marker
    let md = text
      // replace [click] marker with span
      .replace(/\[click(?::(\d+))?\]/gi, (_, count = 1) => {
        clickCount += Number(count)
        return `<span class="slidev-note-click-mark" data-clicks="${clickCount}"></span>`
      })

    // Apply notesAutoRuby
    const keys = Object.keys(notesAutoRuby)
      .sort((b, a) => b.length - a.length)
      // Add word boundaries to the keys when they are simple alphabets or numbers
      .map(i => RE_WORD_CHARS_ONLY.test(i) ? `\\b${i}\\b` : i)

    if (keys.length) {
      const regex = new RegExp(`(${keys.join('|')})`, 'g')
      md = md.replace(
        regex,
        (match) => {
          if (notesAutoRuby[match])
            return `<ruby>${match}<rt>${notesAutoRuby[match]}</rt></ruby>`
          return match
        },
      )
    }

    const html = notesMd.render(md)
    return html
  }

  function withRenderedNote(data: SlideInfo): SlideInfo {
    return {
      ...data,
      ...withoutNotes && { note: '' },
      noteHTML: renderNote(data?.note),
    }
  }
}
