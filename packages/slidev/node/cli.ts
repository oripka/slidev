import module from 'node:module'

// Cache compiled bytecode for the CLI's large dependency graph across runs.
// Must run before that graph is imported, hence the dynamic import below.
module.enableCompileCache?.()

await import('./cli/main')
