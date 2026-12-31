import { Button, ButtonGroup } from 'react-bootstrap';
import type { ProcessStates } from '../../services/api';

interface StateSwitchProps {
  mapId: string;
  states: ProcessStates | null;
  /** Absent when this reader cannot start a future state. */
  onCreate?: () => void;
  creating: boolean;
  onOpen: (mapId: string) => void;
}

/** Between how a process works now and how it is proposed to. */
function StateSwitch({ mapId, states, onCreate, creating, onOpen }: StateSwitchProps) {
  if (!states) return null;
  if (!states.future) {
    return onCreate ? (
      <Button
        variant="outline-secondary"
        size="sm"
        className="text-nowrap"
        disabled={creating}
        title="Copy this process and work out what it should become"
        onClick={onCreate}
      >
        {creating ? 'Creating…' : '+ Future state'}
      </Button>
    ) : null;
  }

  const sides = [
    { label: 'Current state', state: states.current },
    { label: 'Future state', state: states.future },
  ];
  return (
    <ButtonGroup size="sm" aria-label="State of this process">
      {sides.map(({ label, state }) =>
        state ? (
          <Button
            key={label}
            variant="outline-secondary"
            className="text-nowrap"
            active={state.id === mapId}
            aria-pressed={state.id === mapId}
            onClick={() => state.id !== mapId && onOpen(state.id)}
          >
            {label}
          </Button>
        ) : null
      )}
    </ButtonGroup>
  );
}

export default StateSwitch;
