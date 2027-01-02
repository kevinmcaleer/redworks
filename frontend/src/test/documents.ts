import type {
  DocumentAction,
  DocumentRecord,
  DocumentRegister,
  DocumentStep,
} from '../services/api';

export function documentRecord(over: Partial<DocumentRecord> = {}): DocumentRecord {
  return {
    id: 'plan',
    name: 'Project plan',
    description: null,
    needs_approval: false,
    ending: 'undecided',
    keep_for: null,
    template_url: null,
    roles: [],
    ...over,
  };
}

/** One step of "Accounts payable" doing something to the project plan. */
export function documentStep(
  action: DocumentAction,
  role: string | null,
  over: Partial<DocumentStep> = {},
): DocumentStep {
  return {
    document_id: 'plan',
    action,
    status: null,
    map_id: 'map-1',
    node_id: `${action}-${role}`,
    label: `${action} it`,
    role,
    phase_id: 'p1',
    ...over,
  };
}

export function register(
  documents: DocumentRecord[],
  steps: DocumentStep[],
  phases: DocumentRegister['phases'] = [{ id: 'p1', map_id: 'map-1', name: 'Prepare' }],
  over: Partial<DocumentRegister> = {},
): DocumentRegister {
  return { can_edit: true, documents, steps, phases, ...over };
}
