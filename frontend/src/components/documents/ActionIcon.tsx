import type { DocumentAction } from '../../services/api';

const PATHS: Record<DocumentAction, string> = {
  create: 'M8 3v10M3 8h10',
  update: 'M3 13l.8-3L11 2.8 13.2 5 6 12.2z',
  review: 'M7 2.5a4.5 4.5 0 1 0 .01 0M10.3 10.3L14 14',
  approve: 'M2.5 8.5L6.2 12 13.5 4',
  use: 'M3 8h9M8.5 4.5L12 8l-3.5 3.5',
  archive: 'M2 3h12v3H2zM3 6v7h10V6M6.5 9h3',
  destroy: 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.5 8.5h6l.5-8.5',
};

/** What is done to a document. Decoration: the word is always beside it. */
function ActionIcon({ action, size = 14 }: { action: DocumentAction; size?: number }) {
  return (
    <svg
      className="doc-icon"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[action]} />
    </svg>
  );
}

export default ActionIcon;
