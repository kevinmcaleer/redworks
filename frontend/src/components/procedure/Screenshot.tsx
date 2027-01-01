import { Button } from 'react-bootstrap';

/** What the screen looks like at one instruction. */
function Screenshot({
  number,
  url,
  onRemove,
}: {
  number: string;
  url: string;
  onRemove?: () => void;
}) {
  return (
    <figure className="proc-screenshot">
      <img src={url} alt={`Screenshot for instruction ${number}`} />
      {onRemove && (
        <Button
          variant="link"
          size="sm"
          className="d-print-none"
          aria-label={`Remove the screenshot for ${number}`}
          onClick={onRemove}
        >
          Remove screenshot
        </Button>
      )}
    </figure>
  );
}

export default Screenshot;
