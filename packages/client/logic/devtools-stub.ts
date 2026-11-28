// Stand-in for `@vue/devtools-api` in the dev server (see node/vite/extendConfig.ts).
// vue-router imports the devtools API unconditionally in development, which pulls about
// 1 MB of devtools code into the first load of every deck. Presenting does not need the
// router tab of Vue Devtools, so the plugin setup becomes a no-op.
export function setupDevtoolsPlugin(): void {}
export function addCustomTab(): void {}
export function addCustomCommand(): void {}
export function removeCustomCommand(): void {}
export function onDevToolsClientConnected(): void {}
export function onDevToolsConnected(): void {}
