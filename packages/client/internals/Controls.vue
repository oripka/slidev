<script setup lang="ts">
import type { Ref } from 'vue'
import { defineAsyncComponent, ref, shallowRef, watch } from 'vue'
import { useNav } from '../composables/useNav'
import { configs } from '../env'
import { currentContextMenu } from '../logic/contextMenu'
import { showGotoDialog, showInfoDialog, showModuleOverview, showOverview, showRecordingDialog } from '../state'

const { isEmbedded } = useNav()
const drawingEnabled = __SLIDEV_FEATURE_DRAWINGS__ && !configs.drawings.presenterOnly && !isEmbedded.value
const DrawingControls = shallowRef<any>()
if (drawingEnabled)
  import('../internals/DrawingControls.vue').then(v => DrawingControls.value = v.default)

const WebCamera = shallowRef<any>()
const RecordingDialog = shallowRef<any>()
if (__SLIDEV_FEATURE_RECORD__) {
  import('./WebCamera.vue').then(v => WebCamera.value = v.default)
  import('./RecordingDialog.vue').then(v => RecordingDialog.value = v.default)
}

// Overlays stay out of the initial load; each mounts on first open and then stays mounted.
function openedOnce(source: Ref<unknown>) {
  const opened = ref(!!source.value)
  const stop = watch(source, (value) => {
    if (value) {
      opened.value = true
      stop()
    }
  })
  return opened
}

const QuickOverview = defineAsyncComponent(() => import('./QuickOverview.vue'))
const ModuleOverview = defineAsyncComponent(() => import('./ModuleOverview.vue'))
const Goto = defineAsyncComponent(() => import('./Goto.vue'))
const InfoDialog = defineAsyncComponent(() => import('./InfoDialog.vue'))
const ContextMenu = defineAsyncComponent(() => import('./ContextMenu.vue'))

const overviewOpened = openedOnce(showOverview)
const moduleOverviewOpened = openedOnce(showModuleOverview)
const gotoOpened = openedOnce(showGotoDialog)
const infoOpened = openedOnce(showInfoDialog)
const contextMenuOpened = openedOnce(currentContextMenu)
</script>

<template>
  <DrawingControls v-if="DrawingControls" />
  <QuickOverview v-if="overviewOpened" />
  <ModuleOverview v-if="moduleOverviewOpened" />
  <Goto v-if="gotoOpened" />
  <WebCamera v-if="WebCamera" />
  <RecordingDialog v-if="RecordingDialog" v-model="showRecordingDialog" />
  <InfoDialog v-if="configs.info && infoOpened" v-model="showInfoDialog" />
  <ContextMenu v-if="contextMenuOpened" />
</template>
