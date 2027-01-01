import type { Procedure } from '../../services/api';
import { dayInWords, isCheckDue } from '../../utils/procedure';
import GrowingText from './GrowingText';

/** Something that arrives from, or goes on to, somewhere else. */
export interface Passing {
  key: string;
  what: string | null;
  name: string;
}

interface ProcedureFactsProps {
  procedure: Procedure;
  comesIn: Passing[];
  goesOut: Passing[];
  roles: string[];
  /** Left out when it can only be read. */
  onChange?: (change: Partial<Procedure>, gesture: string) => void;
}

type Words = 'when' | 'needs' | 'owner';

const ASKED: Record<Words, { label: string; placeholder: string }> = {
  when: { label: 'Do this when', placeholder: 'What sets it off?' },
  needs: { label: 'You need', placeholder: 'What has to be to hand?' },
  owner: { label: 'Owner', placeholder: 'Who keeps it right?' },
};

/**
 * What to know before the first step.
 *
 * What comes in, what goes out and who does it are read from the process, so
 * they cannot disagree with the maps.
 */
function ProcedureFacts({
  procedure,
  comesIn,
  goesOut,
  roles,
  onChange,
}: ProcedureFactsProps) {
  const asked = (field: Words) => {
    const { label, placeholder } = ASKED[field];
    const said = procedure[field];
    if (!onChange) return said && <Fact label={label}>{said}</Fact>;
    return (
      <Fact label={label} blank={!said}>
        <GrowingText
          label={label}
          value={said}
          placeholder={placeholder}
          maxLength={field === 'owner' ? 255 : 2000}
          onChange={(value) => onChange({ [field]: value }, `procedure-${field}`)}
        />
      </Fact>
    );
  };

  return (
    <dl className="proc-facts">
      {asked('when')}
      {asked('needs')}
      {comesIn.length > 0 && (
        <Fact label="Comes in">
          <Passings found={comesIn} way="from" />
        </Fact>
      )}
      {goesOut.length > 0 && (
        <Fact label="Goes out">
          <Passings found={goesOut} way="to" />
        </Fact>
      )}
      {roles.length > 0 && <Fact label="Who does it">{roles.join(', ')}</Fact>}
      {asked('owner')}
      <CheckBy procedure={procedure} onChange={onChange} />
    </dl>
  );
}

function CheckBy({
  procedure,
  onChange,
}: Pick<ProcedureFactsProps, 'procedure' | 'onChange'>) {
  const day = procedure.check_by;
  if (!onChange && !day) return null;
  return (
    <Fact label="Check it again by" blank={!day}>
      {onChange && (
        <input
          type="date"
          className="form-control form-control-sm d-print-none"
          aria-label="Check it again by"
          value={day ?? ''}
          onChange={(event) =>
            onChange({ check_by: event.target.value || null }, 'procedure-check_by')
          }
        />
      )}
      {day && (
        <span className={onChange ? 'd-none d-print-inline' : undefined}>
          {dayInWords(day)}
        </span>
      )}
      {isCheckDue(procedure) && (
        <span className="ws-tag is-warning d-print-none">Due a check</span>
      )}
    </Fact>
  );
}

function Fact({
  label,
  blank = false,
  children,
}: {
  label: string;
  blank?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className={blank ? 'd-print-none' : undefined}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Passings({ found, way }: { found: Passing[]; way: 'from' | 'to' }) {
  return found.map(({ key, what, name }) => (
    <span key={key} className="d-block">
      {what ? `${what}, ${way} ` : ''}
      <strong>{name}</strong>
    </span>
  ));
}

export default ProcedureFacts;
