# Redworks frontend

The React app: the canvas, the three blueprint views, and everything around
them. See the [root README](../README.md) for what Redworks is and how to run
the whole stack.

```sh
npm ci
npm run dev        # Vite dev server, expects the API at VITE_API_URL
npm run test       # eslint + vitest
npm run coverage   # the same suite, with the 80% thresholds enforced
npm run build      # tsc -b && vite build
```

**Node 22 or newer is required.** On Node 20, jsdom loads an undici that calls
`webidl.util.markAsUncloneable`, which does not exist there, and 43 of the test
files die before running a single assertion — `npm run dev` looks fine while
the suite is quietly broken. There is an `.nvmrc`.

## Layout

```
src/pages/       one per route; Blueprint.tsx hosts the three views
src/components/  canvas nodes, the details dialog, the panels
src/hooks/       auth, canvas state, undo history
src/services/    the API client and the realtime channel
src/utils/       pure logic — layout, outline edits, Mermaid, BPMN, rich text
```

`src/utils/` is where the interesting rules live, and it is tested without a
DOM: what a connected playback path is, what indenting an outline activity
means, what Create Diagram lays out. Anything that can be a pure function in
there rather than a component belongs in there.

## Conventions

See [`agents.md`](../agents.md) at the repository root. The ones that bite most
often here: Bootstrap for layout over custom CSS, separate files for HTML, CSS
and JS, and tests for everything — the coverage gate runs in CI and will fail
the build.

## Styling

Colours, type sizes, spacing, radii and shadows come from the tokens in
`src/styles/tokens.css`; `src/styles/theme.css` hands them to Bootstrap. Use a
Bootstrap variant in a component and a `--rw-*` token in a stylesheet, and
never a raw colour — `src/styles/tokens.test.ts` fails if you do. The rules are
in [`design/design-system.md`](../design/design-system.md).
