import type { SlideRoute } from '@slidev/types'
import type { ComputedRef, Ref } from 'vue'
import configs from '#slidev/configs'
import { watchEffect } from 'vue'

const loaded = new Set<string>()
const loading = new Set<string>()
const RE_TRAILING_SLASH = /\/$/

function resolveUrl(url: string): string {
  if (url.startsWith('http') || url.startsWith('//'))
    return url
  const base = (import.meta.env.BASE_URL || '/').replace(RE_TRAILING_SLASH, '')
  return `${base}${url.startsWith('/') ? url : `/${url}`}`
}

const RETRY_LIMIT = 2
const retries = new Map<string, number>()

function preloadImage(url: string): void {
  const resolved = resolveUrl(url)
  if (loaded.has(resolved) || loading.has(resolved))
    return
  loading.add(resolved)
  const img = new Image()
  img.onload = () => {
    loading.delete(resolved)
    loaded.add(resolved)
    retries.delete(resolved)
  }
  img.onerror = () => {
    loading.delete(resolved)
    // Retry transient preload failures (e.g. flaky network) instead of silently
    // giving up; bounded so genuinely-missing assets aren't hammered.
    const attempts = retries.get(resolved) ?? 0
    if (attempts < RETRY_LIMIT) {
      retries.set(resolved, attempts + 1)
      setTimeout(preloadImage, 1000 * (attempts + 1), url)
    }
  }
  img.src = resolved
}

function preloadSlideImages(route: SlideRoute): void {
  const images = route.meta?.slide?.images
  if (images?.length) {
    for (const url of images)
      preloadImage(url)
  }
}

export function usePreloadImages(
  currentRoute: ComputedRef<SlideRoute>,
  prevRoute: ComputedRef<SlideRoute>,
  nextRoute: ComputedRef<SlideRoute>,
  slides: Ref<SlideRoute[]>,
): void {
  const config = configs.preloadImages
  if (config === false)
    return

  const ahead = Math.max(0, Math.min(10, Math.floor((typeof config === 'object' ? config.ahead : undefined) ?? 3)))

  // Preload current + prev + next + look-ahead window
  watchEffect(() => {
    const current = currentRoute.value
    const all = slides.value
    if (!current || !all?.length)
      return

    preloadSlideImages(current)
    preloadSlideImages(prevRoute.value)
    preloadSlideImages(nextRoute.value)

    // Preload ahead window
    const currentIdx = current.no - 1
    for (let i = 1; i <= ahead; i++) {
      const idx = currentIdx + i
      if (idx < all.length)
        preloadSlideImages(all[idx])
    }
  })
}
