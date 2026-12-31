interface BrandMarkProps {
  /** Rendered edge in pixels. The mark is square. */
  size?: number;
}

/**
 * The Redworks mark: a start event flowing into a gateway — a process, at its
 * smallest — on the one block of brand red a screen is allowed.
 *
 * Decorative wherever it appears, because the word "Redworks" always sits
 * beside it and is what a screen reader should say.
 */
function BrandMark({ size = 24 }: BrandMarkProps) {
  return (
    <svg
      className="brand-mark"
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
    >
      <rect className="brand-mark-tile" width="32" height="32" rx="7" />
      <circle className="brand-mark-line" cx="9.5" cy="16" r="4" />
      <path className="brand-mark-line" d="M13.5 16h4" />
      <path className="brand-mark-fill" d="M23 10l6 6-6 6-6-6z" />
    </svg>
  );
}

export default BrandMark;
