/*
 * Colours that are data rather than decoration.
 *
 * These are the fills a modeller paints onto an element, a legend entry or a
 * property, and they are saved with the blueprint as plain hex — so they live
 * in code rather than in tokens.css, and they must not change once blueprints
 * are using them. Pale on purpose: an element's label has to stay readable in
 * ink on top of any of them. design/design-system.md, "Highlight colours".
 */

/** The classification palette offered when painting diagram elements. */
export const HIGHLIGHT_COLORS: { value: string; name: string }[] = [
  { value: '#fecaca', name: 'Red' },
  { value: '#fed7aa', name: 'Orange' },
  { value: '#fef08a', name: 'Yellow' },
  { value: '#bbf7d0', name: 'Green' },
  { value: '#bfdbfe', name: 'Blue' },
  { value: '#e9d5ff', name: 'Purple' },
];

/** What a new legend entry starts as, before anyone chooses. */
export const DEFAULT_HIGHLIGHT = HIGHLIGHT_COLORS[0].value;

/** The swatch a details property carries until an admin picks one. */
export const DEFAULT_PROPERTY_COLOR = '#64748b';
