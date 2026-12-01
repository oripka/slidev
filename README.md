# Slidev (courseware fork)

A trimmed fork of [Slidev](https://github.com/slidevjs/slidev) (MIT) that runs the
training decks of ripka technologies: handout export, preparation mode, module
overview, solution and skip markers, and a smaller dependency tree.

Branch `courseware` is the working branch. Upstream docs, demos, starters, the
VS Code extension and features the decks do not use (Monaco, Mermaid, PlantUML,
Twoslash, Magic Move, PPTX export, recording, tunnels, MDC, footnotes, remote
assets, the inspector, PDF outlines, JSX) are removed.

## Develop

```bash
pnpm install
pnpm --filter @slidev/types build
pnpm --filter @slidev/cli build
pnpm test
pnpm typecheck
```

The deck project links `@slidev/cli` to `packages/slidev/dist` and `@slidev/client`
to `packages/client`, so the built state of this folder is what the decks run.

## License

MIT, see [LICENSE](./LICENSE).
