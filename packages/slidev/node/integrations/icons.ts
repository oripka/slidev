import type { IconifyJSON } from '@iconify/types'
import { existsSync, readdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export type IconCollections = Record<string, () => Promise<IconifyJSON>>

const collectionsCache = new Map<string, IconCollections>()

/**
 * Locate installed Iconify collections once and share one lazy JSON loader per collection.
 *
 * The default node loader in `@iconify/utils` resolves every collection name through `mlly`
 * for every resolve path, which dominates the first page load. Scanning `node_modules`
 * directly is a handful of `readdir` calls.
 */
export function getIconCollections(resolvePaths: string[]): IconCollections {
  const key = resolvePaths.join('\0')
  let collections = collectionsCache.get(key)
  if (!collections) {
    collections = createIconCollections(resolvePaths)
    collectionsCache.set(key, collections)
  }
  return collections
}

function createIconCollections(resolvePaths: string[]): IconCollections {
  const files = new Map<string, string>()
  for (const dir of resolvePaths.flatMap(nodeModulesDirs)) {
    const scoped = join(dir, '@iconify-json')
    for (const name of safeReaddir(scoped)) {
      const file = join(scoped, name, 'icons.json')
      if (!files.has(name) && existsSync(file))
        files.set(name, file)
    }
    const legacy = join(dir, '@iconify/json/json')
    for (const name of safeReaddir(legacy)) {
      if (name.endsWith('.json') && !files.has(name.slice(0, -5)))
        files.set(name.slice(0, -5), join(legacy, name))
    }
  }

  const loaded = new Map<string, Promise<IconifyJSON>>()
  return Object.fromEntries(
    [...files].map(([name, file]) => [name, () => {
      let json = loaded.get(name)
      if (!json) {
        json = readFile(file, 'utf8').then(text => JSON.parse(text) as IconifyJSON)
        loaded.set(name, json)
      }
      return json
    }]),
  )
}

function nodeModulesDirs(from: string) {
  const dirs: string[] = []
  let dir = from
  while (true) {
    dirs.push(join(dir, 'node_modules'))
    const parent = dirname(dir)
    if (parent === dir)
      return dirs
    dir = parent
  }
}

function safeReaddir(dir: string) {
  try {
    return readdirSync(dir)
  }
  catch {
    return []
  }
}
