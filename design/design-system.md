# Redworks design system

How Redworks looks, and how to keep it looking that way. The values live in
code; this document is the reasoning and the rules for choosing between them.

| What | Where |
| --- | --- |
| Tokens: every colour, size, radius and shadow | `frontend/src/styles/tokens.css` |
| Bootstrap, themed from the tokens | `frontend/src/styles/theme.css` |
| Typefaces, bundled | `frontend/src/styles/fonts.css` |
| Colours saved with a blueprint | `frontend/src/styles/highlights.ts` |
| The mark | `frontend/src/components/BrandMark.tsx`, `frontend/public/redworks.svg` |
| The fence | `frontend/src/styles/tokens.test.ts` |

## The idea

A drafting office: **ink on paper, a blueprint on the table, and one red
stamp.**

- **Ink** is the interface. Text, the masthead, and the primary button are the
  darkest things on the screen.
- **Paper** is where work happens. The page is a warm off-white; the diagram
  canvas and anything you type into are true white, so the brightest surface is
  always the thing being worked on.
- **Blueprint blue** is the drawing and whatever points at it: activities,
  lanes, links, focus, selection.
- **Works red** is the brand. It appears as the mark, as the line under the
  page or view you are on — and on anything that cannot be taken back.

## Colour

Two layers in `tokens.css`. The **palette** is the ramps (`--rw-red-600`,
`--rw-ink-200`). The **roles** are what a stylesheet actually uses
(`--rw-color-border`, `--rw-color-focus`). Reach for a role. If no role fits,
that is a design question — add a role, do not borrow a ramp step.

### Rules

1. **Red never means "go".** A filled dark button is the primary action; a red
   button destroys something. This is why the primary button is ink and not the
   brand colour: Open and Delete sit side by side on every blueprint card, and
   two red buttons would be indistinguishable.
2. **One primary button per screen.** `variant="primary"` is the thing the
   screen is for (New process, Share, Sign in). Everything else is
   `outline-secondary`.
3. **Blue points, it does not act.** Links, the focus ring, the selected row,
   a checked switch, a selected diagram element. If it says "this one", it is
   blue.
4. **Status is its own set.** Green done, amber look-at-this, red broken or
   destructive, orange for a reference that has gone missing. Never use a
   status colour for decoration.
5. **Badges are tints, not blocks.** Pale ground, dark text of the same hue.
   A row of statuses should read as words.
6. **No raw colours.** Not in CSS, not in a `style` prop. The test fails.

### Contrast

Every text role is at least 4.5:1 on the surfaces it is used on: ink-500
(muted text) is 5.6:1 on white and 5.0:1 on the sunken surface; blueprint blue
is 6.1:1; works red is 5.7:1; white on the primary button is 15:1.
`--rw-color-text-faint` (2.7:1) is for placeholders and disabled labels only —
never for anything a person needs to read.

### Highlight colours

The six pale fills a modeller paints onto diagram elements and legend entries
are **data**: they are saved with the blueprint as hex. They live in
`highlights.ts`, not in the tokens, and must not change once blueprints use
them. They are pale so an ink label stays readable on any of them.

## Type

IBM Plex, bundled with the app (no font host — Redworks is self-hosted and
must draw correctly on a closed network).

| Family | Token | For |
| --- | --- | --- |
| Plex Sans | `--rw-font-sans` | The interface |
| Plex Sans Condensed | `--rw-font-condensed` | Labels on diagram elements and edges, where a fixed box has to hold a real activity name |
| Plex Mono | `--rw-font-mono` | Mermaid source, documentation source, anything that is code |

The scale has seven steps and no others: 10, 12, 13, **15 (base)**, 18, 22, 28
px (`--rw-text-2xs` … `--rw-text-2xl`). Three weights: 400, 500 (controls and
navigation), 600 (headings and emphasis). No bold 700.

Small headings (`h6`) and table column heads are **labels**: 12px, capitals,
letter-spaced, muted. Use them to name a group, never for a sentence.

Sentence case everywhere — buttons, headings, menu items. "New process", not
"New Process".

## Space, shape, depth

- **Space** is a 4px grid, `--rw-space-1` (4px) to `--rw-space-7` (48px).
  Bootstrap's spacing utilities already sit on it; use those in markup and the
  tokens in CSS.
- **Side panels share one width** (`--rw-panel-width`, 280px) so the canvas
  does not jump when you switch between the outline, Analyze and the
  properties panel.
- **Radius** has four steps: 2px for marks on a diagram element, 4px for chips
  and rows, 6px for buttons, inputs and cards, 10px for dialogs, floating
  panels and diagram activities. Circles are events and avatars only.
- **Shadow means floating.** Menus, pickers, dialogs, and a thing mid-drag
  cast one. Nothing resting on the page does — separate with a border instead.

## The diagram

BPMN's own conventions, in the system's hues. These are meanings, not
decoration, and they are the same in the editor, in Analyze, in playbacks and
in the published view.

| Element | Looks like | Token |
| --- | --- | --- |
| Activity | White box, blue border, 10px corners | `--rw-canvas-activity` |
| System task | Grey box | `--rw-canvas-system` |
| Gateway | Amber diamond | `--rw-canvas-gateway` |
| Somebody outside | Black bar with no fill | `--rw-color-text` |
| Message | Dashed line, open arrowhead. Nothing else is dashed | `--rw-color-text` |
| Start event | Thin green ring | `--rw-color-success-strong` |
| End event | Thick red ring | `--rw-color-danger-hover` |
| Lane | Faint blue wash, solid blue name tab | `--rw-canvas-lane-tint` |
| Selected | Blue ring standing 3px off the shape | `--rw-color-focus` |
| Pinned | Orange ring | `--rw-color-attention` |
| Number clash | Red counter | `--rw-color-danger` |

## The workspace

- **The capture table is a form that looks like a table.** Boxes have no border
  until they have focus, a missing answer is a quiet prompt ("Add role"), and
  the row being worked on is tinted blue.
- **Chips are systems.** A pressed chip is highlighted on every view, and
  whatever does not use it fades rather than disappears.
- **Tags say something about a step**: red for a pain point to act on, amber for
  a milder one or something still to confirm, blue for steps inside it.
- **Lists are tables** (`.data-table`), with fields that look like text until
  they are pointed at (`.quiet-field`).

## Using it

**In a component**, use Bootstrap as before. `<Button variant="primary">`,
`<Badge bg="success">`, `<Alert variant="warning">` are already on-system,
because `theme.css` answers Bootstrap's own variables with tokens.

**In a stylesheet**, use tokens:

```css
.thing {
  background: var(--rw-color-surface);
  border: 1px solid var(--rw-color-border);
  border-radius: var(--rw-radius-md);
  padding: var(--rw-space-3);
  font-size: var(--rw-text-sm);
}
```

**To change the look**, change `tokens.css`. To retheme a Bootstrap component,
change `theme.css`. A component should never need to know.

**Stylesheet order** is set in `main.tsx` and matters: Bootstrap, fonts,
tokens, theme, then the app's own styles.

## Not yet

- **Dark theme.** The roles are split from the palette so one can be added by
  redefining the roles under `[data-bs-theme="dark"]`; nothing has been
  designed for it yet.
- **Icons.** The app mostly uses text glyphs (↶, ×); the navbar bell and app
  switcher are inline SVGs. A real icon set is the obvious next step.
- **The diagram toolbar.** Twenty palette chips in three rows is on-system but
  still a wall; it wants a layout pass of its own.
