/** A line set apart: what to watch for, or how to know it worked. */
function Callout({
  kind,
  blank = false,
  children,
}: {
  kind: 'warning' | 'done';
  /** Nothing in it yet, so nothing to print. */
  blank?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className={`proc-callout is-${kind}${blank ? ' d-print-none' : ''}`}>
      <strong>{kind === 'warning' ? 'Watch out' : 'Done when'}</strong>
      {children}
    </div>
  );
}

export default Callout;
