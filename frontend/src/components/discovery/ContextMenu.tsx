import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { fitOnScreen } from '../../utils/fitOnScreen';
import '../../styles/context-menu.css';

export interface MenuPosition {
  x: number;
  y: number;
}

export interface MenuAction {
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  variant?: 'danger';
}

interface ContextMenuProps {
  at: MenuPosition;
  actions: MenuAction[];
  onClose: () => void;
}

/**
 * A right-click menu that closes on the next click or on Escape.
 *
 * Listens on the document rather than relying on a blur: the menu has to close
 * when the user clicks anywhere at all, including on a card behind it, and a
 * click that dismisses the menu should not also count as a click on the card.
 */
function ContextMenu({ at, actions, onClose }: ContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState(at);

  // Measured before paint, so a menu opened low on the screen appears already
  // moved up rather than jumping there.
  useLayoutEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    setPosition({
      x: fitOnScreen(at.x, menu.offsetWidth, window.innerWidth),
      y: fitOnScreen(at.y, menu.offsetHeight, window.innerHeight),
    });
  }, [at.x, at.y, actions.length]);

  useEffect(() => {
    const dismiss = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };

    document.addEventListener('mousedown', dismiss);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', dismiss);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      className="discovery-context-menu"
      style={{ top: position.y, left: position.x }}
      role="menu"
    >
      {actions.map((action) => (
        <button
          key={action.label}
          type="button"
          role="menuitem"
          className={`discovery-context-item${
            action.variant === 'danger' ? ' text-danger' : ''
          }`}
          disabled={action.disabled}
          onClick={() => {
            action.onSelect();
            onClose();
          }}
        >
          {action.label}
        </button>
      ))}
    </div>
  );
}

export default ContextMenu;
