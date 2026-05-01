<script setup lang="ts">
import { throttledWatch, useEventListener } from '@vueuse/core'
import { computed, ref, watch } from 'vue'
import { useNav } from '../composables/useNav'
import { useDynamicSlideInfo } from '../composables/useSlideInfo'
import { activeElement, editorHeight, editorWidth, isInputting, showEditor, isEditorVertical as vertical } from '../state'
import IconButton from './IconButton.vue'
import Modal from './Modal.vue'
import ShikiEditor from './ShikiEditor.vue'

const props = defineProps<{
  resize?: boolean
}>()

const RE_FRONTMATTER_BLOCK = /^---\n([\s\S]*?)\n---\n/

const { currentSlideNo, go, openInEditor, slides } = useNav()

const tab = ref<'content' | 'note'>('content')
const content = ref('')
const note = ref('')
const dirty = ref(false)
const showInsertImageSlide = ref(false)
const insertTitle = ref('')
const insertImageUrl = ref('')
const insertImageDataUrl = ref('')
const insertImageName = ref('')
const inserting = ref(false)
const insertError = ref('')
const insertImagePreview = computed(() => insertImageDataUrl.value || insertImageUrl.value.trim())
const showDeleteSlide = ref(false)
const deleting = ref(false)
const deleteError = ref('')

const { info, update } = useDynamicSlideInfo(currentSlideNo)

function sleep(ms: number) {
  return new Promise(resolve => window.setTimeout(resolve, ms))
}

async function navigateToSlide(no: number, expectedTotal?: number) {
  const timeoutAt = Date.now() + 10000
  while (Date.now() < timeoutAt) {
    const ready = expectedTotal == null || slides.value.length === expectedTotal
    if (ready && slides.value.some(slide => slide.no === no)) {
      await go(no)
      return true
    }
    await sleep(50)
  }

  return false
}

async function navigateToSlideWhenReady(no: number, expectedTotal?: number) {
  const navigated = await navigateToSlide(no, expectedTotal)
  if (!navigated)
    console.warn('[Slidev] Deck did not refresh after slide edit; use the restart shortcut to reload the slide list.')
}

watch(
  info,
  (v) => {
    if (!isInputting.value) {
      note.value = (v?.note || '').trim()
      const frontmatterPart = v?.frontmatterRaw?.trim() ? `---\n${v.frontmatterRaw.trim()}\n---\n\n` : ''
      content.value = frontmatterPart + (v?.source.contentRaw || '').trim()
      dirty.value = false
    }
  },
  { immediate: true },
)

async function save() {
  dirty.value = false

  let frontmatterRaw: string | undefined
  const contentOnly = content.value.trim().replace(RE_FRONTMATTER_BLOCK, (_, f) => {
    frontmatterRaw = f
    return ''
  })

  await update({
    note: note.value || undefined,
    content: contentOnly,
    frontmatterRaw,
  })
}

function close() {
  showEditor.value = false
}

function resetInsertImageSlide() {
  insertTitle.value = ''
  insertImageUrl.value = ''
  insertImageDataUrl.value = ''
  insertImageName.value = ''
  insertError.value = ''
}

function openInsertImageSlide() {
  resetInsertImageSlide()
  showInsertImageSlide.value = true
}

function readImageFile(file: File) {
  if (!file.type.startsWith('image/')) {
    insertError.value = 'Choose an image file.'
    return
  }

  const reader = new FileReader()
  reader.addEventListener('load', () => {
    insertImageDataUrl.value = String(reader.result || '')
    insertImageUrl.value = ''
    insertImageName.value = file.name
    insertError.value = ''
  })
  reader.readAsDataURL(file)
}

function onImageFileChange(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (file)
    readImageFile(file)
}

async function onInsertPaste(event: ClipboardEvent) {
  const file = Array.from(event.clipboardData?.files || []).find(file => file.type.startsWith('image/'))
  if (!file)
    return
  event.preventDefault()
  readImageFile(file)
}

async function insertImageSlide() {
  if (!insertTitle.value.trim() && !insertImageUrl.value.trim() && !insertImageDataUrl.value) {
    insertError.value = 'Add a title or an image.'
    return
  }

  inserting.value = true
  insertError.value = ''
  try {
    const expectedTotal = slides.value.length + 1
    const body = insertImageDataUrl.value
      ? { title: insertTitle.value, imageDataUrl: insertImageDataUrl.value }
      : { title: insertTitle.value, image: insertImageUrl.value }
    const response = await fetch(`/__slidev/slides/${currentSlideNo.value}/insert-after`, {
      method: 'POST',
      headers: {
        'Accept': 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    })
    const text = await response.text()
    const result = text ? JSON.parse(text) : {}
    if (!response.ok) {
      throw new Error(
        result.error
        || `Unable to insert slide (${response.status} ${response.statusText || 'empty response'}). Restart the Slidev server if it is still running an older build.`,
      )
    }

    showInsertImageSlide.value = false
    resetInsertImageSlide()
    if (result.no)
      void navigateToSlideWhenReady(result.no, expectedTotal)
  }
  catch (error) {
    insertError.value = error instanceof SyntaxError
      ? 'Slidev returned an invalid response. Restart the Slidev server so it picks up the rebuilt package.'
      : error instanceof Error ? error.message : String(error)
  }
  finally {
    inserting.value = false
  }
}

async function deleteSlide() {
  deleting.value = true
  deleteError.value = ''
  try {
    const expectedTotal = slides.value.length - 1
    const response = await fetch(`/__slidev/slides/${currentSlideNo.value}/delete`, {
      method: 'DELETE',
      headers: {
        Accept: 'application/json',
      },
    })
    const text = await response.text()
    const result = text ? JSON.parse(text) : {}
    if (!response.ok) {
      throw new Error(
        result.error
        || `Unable to delete slide (${response.status} ${response.statusText || 'empty response'}). Restart the Slidev server if it is still running an older build.`,
      )
    }

    showDeleteSlide.value = false
    if (result.no)
      void navigateToSlideWhenReady(result.no, expectedTotal)
  }
  catch (error) {
    deleteError.value = error instanceof SyntaxError
      ? 'Slidev returned an invalid response. Restart the Slidev server so it picks up the rebuilt package.'
      : error instanceof Error ? error.message : String(error)
  }
  finally {
    deleting.value = false
  }
}

useEventListener('keydown', (e) => {
  if (activeElement.value?.tagName === 'TEXTAREA' && e.code === 'KeyS' && (e.ctrlKey || e.metaKey)) {
    save()
    e.preventDefault()
  }
})

const contentRef = computed({
  get() { return content.value },
  set(v) {
    if (content.value.trim() !== v.trim())
      dirty.value = true
    content.value = v
  },
})

const noteRef = computed({
  get() { return note.value },
  set(v) {
    note.value = v
    dirty.value = true
  },
})

const handlerDown = ref(false)
function onHandlerDown() {
  handlerDown.value = true
}
function updateSize(v?: number) {
  if (vertical.value)
    editorHeight.value = Math.min(Math.max(300, v ?? editorHeight.value), window.innerHeight - 200)
  else
    editorWidth.value = Math.min(Math.max(318, v ?? editorWidth.value), window.innerWidth - 200)
}
function switchTab(newTab: typeof tab.value) {
  tab.value = newTab
  // @ts-expect-error force cast
  document.activeElement?.blur?.()
}

if (props.resize) {
  useEventListener('pointermove', (e) => {
    if (handlerDown.value) {
      updateSize(vertical.value
        ? window.innerHeight - e.pageY
        : window.innerWidth - e.pageX)
    }
  }, { passive: true })
  useEventListener('pointerup', () => {
    handlerDown.value = false
  })
  useEventListener('resize', () => {
    updateSize()
  })
}

throttledWatch(
  [content, note],
  () => {
    if (dirty.value)
      save()
  },
  { throttle: 500 },
)
</script>

<template>
  <div
    v-if="resize" class="fixed bg-gray-400 select-none opacity-0 hover:opacity-10 z-dragging"
    :class="vertical ? 'left-0 right-0 w-full h-10px' : 'top-0 bottom-0 w-10px h-full'" :style="{
      opacity: handlerDown ? '0.3' : undefined,
      bottom: vertical ? `${editorHeight - 5}px` : undefined,
      right: !vertical ? `${editorWidth - 5}px` : undefined,
      cursor: vertical ? 'row-resize' : 'col-resize',
    }" @pointerdown="onHandlerDown"
  />
  <div
    class="shadow bg-main p-2 pt-4 grid grid-rows-[max-content_1fr] h-full overflow-hidden"
    :class="resize ? 'border-l border-gray-400 border-opacity-20' : ''"
    :style="resize ? {
      height: vertical ? `${editorHeight}px` : undefined,
      width: !vertical ? `${editorWidth}px` : undefined,
    } : {}"
  >
    <div class="flex pb-2 text-xl -mt-1">
      <div class="mr-4 rounded flex">
        <IconButton
          title="Switch to content tab" :class="tab === 'content' ? 'text-primary' : ''"
          @click="switchTab('content')"
        >
          <div class="i-carbon:account" />
        </IconButton>
        <IconButton
          title="Switch to notes tab" :class="tab === 'note' ? 'text-primary' : ''"
          @click="switchTab('note')"
        >
          <div class="i-carbon:align-box-bottom-right" />
        </IconButton>
      </div>
      <span class="text-2xl pt-1">
        {{ tab === 'content' ? 'Slide' : 'Notes' }}
      </span>
      <div class="flex-auto" />
      <template v-if="resize">
        <IconButton v-if="vertical" title="Dock to right" @click="vertical = false">
          <div class="i-carbon:open-panel-right" />
        </IconButton>
        <IconButton v-else title="Dock to bottom" @click="vertical = true">
          <div class="i-carbon:open-panel-bottom" />
        </IconButton>
      </template>
      <IconButton title="Open in editor" @click="openInEditor()">
        <div class="i-carbon:launch" />
      </IconButton>
      <IconButton title="Add image slide after current slide" @click="openInsertImageSlide">
        <div class="i-carbon:add-alt" />
      </IconButton>
      <IconButton title="Delete current slide and generated assets" @click="showDeleteSlide = true">
        <div class="i-carbon:trash-can" />
      </IconButton>
      <IconButton title="Close" @click="close">
        <div class="i-carbon:close" />
      </IconButton>
    </div>
    <div class="relative overflow-hidden rounded" style="background-color: var(--slidev-code-background)">
      <ShikiEditor v-show="tab === 'content'" v-model="contentRef" placeholder="Create slide content..." />
      <ShikiEditor v-show="tab === 'note'" v-model="noteRef" placeholder="Write some notes..." />
    </div>
    <Modal v-model="showInsertImageSlide" class="w-[min(92vw,520px)] p-5">
      <form class="grid gap-4" @submit.prevent="insertImageSlide" @paste="onInsertPaste">
        <div>
          <div class="text-lg font-semibold">
            Add image slide
          </div>
          <div class="text-sm opacity-60">
            Inserted after slide {{ currentSlideNo }}
          </div>
        </div>

        <label class="grid gap-1 text-sm">
          <span class="opacity-70">Title</span>
          <input
            v-model="insertTitle"
            class="rounded border border-main bg-transparent px-3 py-2 outline-none focus:border-primary"
            placeholder="Slide title"
            autofocus
          >
        </label>

        <label class="grid gap-1 text-sm">
          <span class="opacity-70">Image URL</span>
          <input
            v-model="insertImageUrl"
            class="rounded border border-main bg-transparent px-3 py-2 outline-none focus:border-primary"
            placeholder="/images/screenshot.png or paste an image"
          >
        </label>

        <label class="grid place-items-center rounded border border-dashed border-main px-4 py-6 text-sm cursor-pointer hover:border-primary transition">
          <input type="file" accept="image/*" class="hidden" @change="onImageFileChange">
          <span v-if="insertImageName">{{ insertImageName }}</span>
          <span v-else class="opacity-70">Choose an image or paste a screenshot here</span>
        </label>

        <div
          v-if="insertImagePreview"
          class="grid gap-2"
        >
          <span class="text-sm opacity-70">Preview</span>
          <div class="h-48 rounded border border-main bg-gray-100/40 dark:bg-gray-800/40 overflow-hidden grid place-items-center">
            <img
              :src="insertImagePreview"
              alt=""
              class="max-h-full max-w-full object-contain"
            >
          </div>
        </div>

        <div v-if="insertError" class="text-red-500 text-sm">
          {{ insertError }}
        </div>

        <div class="flex justify-end gap-2">
          <button type="button" class="slidev-icon-btn aspect-ratio-initial px-3 text-base" @click="showInsertImageSlide = false">
            Cancel
          </button>
          <button type="submit" class="slidev-icon-btn aspect-ratio-initial px-3 text-base text-primary" :disabled="inserting">
            {{ inserting ? 'Adding...' : 'Add slide' }}
          </button>
        </div>
      </form>
    </Modal>
    <Modal v-model="showDeleteSlide" class="w-[min(92vw,440px)] p-5">
      <form class="grid gap-4" @submit.prevent="deleteSlide">
        <div>
          <div class="text-lg font-semibold">
            Delete slide {{ currentSlideNo }}
          </div>
          <div class="text-sm opacity-60">
            Removes this slide from its markdown file and deletes generated /slidev-assets files referenced by it.
          </div>
        </div>

        <div v-if="deleteError" class="text-red-500 text-sm">
          {{ deleteError }}
        </div>

        <div class="flex justify-end gap-2">
          <button type="button" class="slidev-icon-btn aspect-ratio-initial px-3 text-base" @click="showDeleteSlide = false">
            Cancel
          </button>
          <button type="submit" class="slidev-icon-btn aspect-ratio-initial px-3 text-base text-red-500" :disabled="deleting">
            {{ deleting ? 'Deleting...' : 'Delete slide' }}
          </button>
        </div>
      </form>
    </Modal>
  </div>
</template>
