import { slides } from './slides'

let loading: Promise<void> | undefined

/**
 * In dev the slide index comes without speaker notes, they are most of its
 * weight in a large deck. A slide brings its own note when it loads; the views
 * that show notes of slides that are not loaded call this first.
 */
export function loadSlideNotes(): Promise<void> {
  if (!__DEV__)
    return Promise.resolve()
  return loading ??= import('#slidev/notes')
    .then(({ notes }) => {
      slides.value.forEach((route, idx) => {
        const slide = route.meta?.slide
        const entry = notes[idx]
        // A loaded or edited slide already has the current note
        if (slide && entry && slide.noteHTML === undefined)
          Object.assign(slide, { note: entry[0], noteHTML: entry[1] })
      })
    })
    .catch((error) => {
      loading = undefined
      console.error('Failed to load speaker notes', error)
    })
}
