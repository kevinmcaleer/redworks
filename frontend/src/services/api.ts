// Relative by default: the API is served from the app's own origin — by the
// reverse proxy in production and by Vite's dev proxy in `npm run dev` — so
// there is no CORS to configure and session cookies stay first-party.
export const API_BASE_URL = import.meta.env.VITE_API_URL || '/api';

/**
 * An HTTP error carrying its status, so callers can distinguish a stale-save
 * conflict (409) from a genuine failure without parsing the message.
 */
export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }

  get isConflict(): boolean {
    return this.status === 409;
  }

  get isNotFound(): boolean {
    return this.status === 404;
  }

  get isUnauthenticated(): boolean {
    return this.status === 401;
  }

  /** The session is fine, but this account may not do that (unverified, wrong org). */
  get isForbidden(): boolean {
    return this.status === 403;
  }
}

const CSRF_COOKIE = 'redworks_csrf';
const CSRF_HEADER = 'X-CSRF-Token';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Read the CSRF cookie.
 *
 * Session tokens live in httpOnly cookies the browser sends automatically and
 * JavaScript cannot read (issue #16). This one is deliberately readable — the
 * server checks that a mutating request echoes it in a header, which a page on
 * another origin cannot do because it cannot read our cookies.
 */
export function readCsrfToken(): string | null {
  // Guarded so the client is usable outside a browser (tests, SSR).
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(new RegExp(`(?:^|; )${CSRF_COOKIE}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

interface ValidationIssue {
  loc?: (string | number)[];
  msg?: string;
}

/**
 * Turn an error body into something worth showing a user.
 *
 * FastAPI answers a validation failure with `detail` as a *list* of field
 * issues, not a string. Interpolating that straight into a message produces
 * "[object Object]", so each issue is rendered with the field it came from.
 */
export function formatErrorDetail(detail: unknown, status: number): string {
  if (typeof detail === 'string' && detail) return detail;

  if (Array.isArray(detail)) {
    const parts = (detail as ValidationIssue[])
      .map((issue) => {
        const message = issue.msg ?? 'is invalid';
        // loc is like ["body", "email"]; the field name is the last entry.
        const field = issue.loc?.filter((p) => p !== 'body').pop();
        return field ? `${String(field)}: ${message}` : message;
      })
      .filter(Boolean);
    if (parts.length) return parts.join('; ');
  }

  return `Request failed (${status})`;
}

/** Notified when the server says the session is gone, so the app can react once. */
type UnauthenticatedHandler = () => void;
let onUnauthenticated: UnauthenticatedHandler | null = null;

export function setUnauthenticatedHandler(handler: UnauthenticatedHandler | null): void {
  onUnauthenticated = handler;
}

async function request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method ?? 'GET').toUpperCase();

  const headers: Record<string, string> = {
    // A multipart body carries its own content type, including a boundary the
    // browser generates — setting it here would produce a body the server
    // cannot parse.
    ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
    ...(options.headers as Record<string, string> | undefined),
  };

  if (!SAFE_METHODS.has(method)) {
    const csrf = readCsrfToken();
    if (csrf) headers[CSRF_HEADER] = csrf;
  }

  const response = await fetch(`${API_BASE_URL}${endpoint}`, {
    ...options,
    headers,
    // Session cookies are httpOnly, so they only travel if the request opts in.
    credentials: 'include',
  });

  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const error = new ApiError(
      response.status,
      formatErrorDetail(body.detail, response.status)
    );

    // Let the app clear its user and redirect once, rather than every caller
    // having to recognise a dead session.
    if (error.isUnauthenticated && !endpoint.startsWith('/auth/')) {
      onUnauthenticated?.();
    }
    throw error;
  }

  // 204 No Content has no body to parse.
  if (response.status === 204) {
    return undefined as T;
  }

  return response.json();
}

export const api = {
  get: <T>(endpoint: string) => request<T>(endpoint),

  post: <T>(endpoint: string, data: unknown) =>
    request<T>(endpoint, { method: 'POST', body: JSON.stringify(data) }),

  put: <T>(endpoint: string, data: unknown) =>
    request<T>(endpoint, { method: 'PUT', body: JSON.stringify(data) }),

  delete: <T>(endpoint: string) => request<T>(endpoint, { method: 'DELETE' }),

  /** A file, as multipart. Everything else about a request is unchanged. */
  upload: <T>(endpoint: string, form: FormData) =>
    request<T>(endpoint, { method: 'POST', body: form }),
};

// ------------------------------------------------------------------- types
// These mirror the Pydantic models in backend/app/schemas. Field names are
// snake_case because they cross the wire unchanged.

export type MapStatus = 'draft' | 'published' | 'archived';

export interface ProcessMap {
  id: string;
  organization_id: string;
  team_id: string | null;
  parent_map_id: string | null;
  /** On a future state, the process it proposes to replace. */
  current_state_id?: string | null;
  created_by: string;
  name: string;
  description: string | null;
  version: number;
  status: MapStatus;
  /** Null until Create Diagram has run. */
  diagram_generated_at: string | null;
  /** Whether activity numbers are drawn. Per blueprint, not per user. */
  show_numbering: boolean;
  /** The snapshot viewers see. Null means never published. */
  published_snapshot_id: string | null;
  /** The space it lives in. Null = unfiled, visible org-wide by role. */
  space_id: string | null;
  /** process | decision (Roadmap 19). */
  artifact_type: string;
  /** Its labels, for the Library and clickable filtering. */
  tags: string[];
  created_at: string;
  updated_at: string;
}

/**
 * What a node is, in two parts.
 *
 * `kind` is the BPMN category — three of them, and there will not be more.
 * `subtype` is the flavour within it and is the half that grows as the rest of
 * the vocabulary arrives. Mirrors `backend/app/models/node_kinds.py`.
 */
export type NodeKind = 'activity' | 'gateway' | 'event' | 'annotation' | 'decision';

export const NODE_SUBTYPES: Record<NodeKind, readonly string[]> = {
  activity: [
    'normal',
    'decision',
    'user',
    'service',
    'robot',
    'subprocess',
    'check',
    'wait',
    'message',
  ],
  gateway: ['exclusive', 'parallel', 'inclusive'],
  event: [
    'start_normal',
    'start_message',
    'start_timer',
    'end_normal',
    'end_message',
    'end_error',
    'intermediate_message',
    'intermediate_timer',
    'boundary_message',
    'boundary_timer',
    'boundary_error',
  ],
  annotation: ['text'],
  decision: ['decision', 'input'],
};

export interface MapNode {
  id: string;
  map_id: string;
  swimlane_id: string | null;
  milestone_id: string | null;
  parent_node_id: string | null;
  /** The activity a boundary event sits on. */
  attached_to_node_id: string | null;
  linked_map_id: string | null;
  /** How many problems are recorded against it, so the canvas can mark it. */
  problem_count?: number;
  documentation?: string | null;
  kind: NodeKind;
  subtype: string;
  label: string | null;
  description: string | null;
  /** Who does the work. Drives which lane the node belongs in. */
  participant: string | null;
  /** A number the modeller chose, overriding the one derived from flow order. */
  custom_number: string | null;
  /** The analysis colour the legend explains. */
  color: string | null;
  position_x: number;
  position_y: number;
  width: number | null;
  height: number | null;
  order_index: number;
  /** Held where the user put it; Reset Layout leaves it alone. */
  pinned: boolean;
  data: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface Milestone {
  id: string;
  map_id: string;
  name: string;
  color: string | null;
  order_index: number;
  created_at: string;
  updated_at: string;
}

export interface MapEdge {
  id: string;
  map_id: string;
  source_node_id: string;
  target_node_id: string;
  label: string | null;
  edge_type: string;
  waypoints: unknown[];
  /** Which point on each element the line docks to. */
  source_handle: string | null;
  target_handle: string | null;
  created_at: string;
  updated_at: string;
}

export interface Swimlane {
  id: string;
  map_id: string;
  name: string;
  role: string | null;
  color: string | null;
  order_index: number;
  created_at: string;
  updated_at: string;
}

/**
 * The dimensions auto-layout works in, sent by the server rather than
 * duplicated here. The editor snaps to the same grid the server lays out on,
 * and two copies of these numbers would eventually disagree by a few pixels in
 * a way nobody would think to test.
 */
export interface GridGeometry {
  column_width: number;
  lane_height: number;
  node_width: number;
  node_height: number;
  stack_spacing: number;
  event_size: number;
}

export interface Canvas {
  map_id: string;
  version: number;
  grid: GridGeometry;
  swimlanes: Swimlane[];
  milestones: Milestone[];
  nodes: MapNode[];
  edges: MapEdge[];
}

export interface CreateMapRequest {
  name: string;
  description?: string | null;
  team_id?: string | null;
  parent_map_id?: string | null;
  space_id?: string | null;
  /** process | decision (Roadmap 19). */
  artifact_type?: 'process' | 'decision';
  /** Number a name that is in use, rather than refuse it. */
  number_if_taken?: boolean;
}

export interface UpdateMapRequest {
  name?: string;
  description?: string | null;
  status?: MapStatus;
  show_numbering?: boolean;
}

// A save says what the map *is*: anything left out is deleted. Elements carry
// their current id as `local_id` — the persisted one for anything loaded, an
// invented string for anything just created — and the server matches on that,
// so ids survive a save. Edges and lane assignments reference the same ids.

export interface CanvasSaveNode {
  local_id: string;
  kind: NodeKind;
  subtype: string;
  label?: string | null;
  description?: string | null;
  participant?: string | null;
  custom_number?: string | null;
  color?: string | null;
  position_x: number;
  position_y: number;
  width?: number | null;
  height?: number | null;
  order_index?: number;
  pinned?: boolean;
  swimlane_local_id?: string | null;
  milestone_local_id?: string | null;
  parent_local_id?: string | null;
  attached_to_local_id?: string | null;
  linked_map_id?: string | null;
  data?: Record<string, unknown>;
}

export interface CanvasSaveEdge {
  local_id: string;
  source_local_id: string;
  target_local_id: string;
  label?: string | null;
  edge_type?: string;
  waypoints?: unknown[];
  source_handle?: string | null;
  target_handle?: string | null;
}

export interface CanvasSaveSwimlane {
  local_id: string;
  name: string;
  role?: string | null;
  color?: string | null;
  order_index?: number;
}

export interface CanvasSaveMilestone {
  local_id: string;
  name: string;
  color?: string | null;
  order_index?: number;
}

export interface CanvasSaveRequest {
  version: number;
  swimlanes: CanvasSaveSwimlane[];
  milestones?: CanvasSaveMilestone[];
  nodes: CanvasSaveNode[];
  edges: CanvasSaveEdge[];
}

export interface CanvasSaveResult {
  map_id: string;
  version: number;
  swimlane_ids: Record<string, string>;
  milestone_ids: Record<string, string>;
  node_ids: Record<string, string>;
  edge_ids: Record<string, string>;
}

// ----------------------------------------------------------- discovery map

// The same activities the diagram holds, seen as an outline. `id` absent means
// new; present means "this existing activity, moved and relabelled", which is
// how a save keeps the diagram positions and edges the outline knows nothing
// about. Order is positional — the server reads it from the array.

export type DocumentAction =
  | 'create'
  | 'update'
  | 'review'
  | 'approve'
  | 'use'
  | 'archive'
  | 'destroy';

/** One thing a step does to one document. */
export interface StepDocument {
  /** Absent until a save has found or added the document. */
  document_id?: string | null;
  name: string;
  action: DocumentAction;
  /** The state it is left in, when the action does not say enough. */
  status?: string | null;
}

export interface DiscoveryActivity {
  id?: string | null;
  /** Who does the work. Captured here, read by Create Diagram. */
  participant?: string | null;
  /** What it is done in. Left out of a save, the step keeps what it has. */
  systems?: string[] | null;
  /** What it does to which documents. Left out, the step keeps what it has. */
  documents?: StepDocument[] | null;
  /**
   * The editor's own handle, kept for the activity's whole life and echoed
   * back in the save result. It is what lets a client still being typed into
   * learn the id of something it just captured without adopting the server's
   * whole answer — which would undo the keystroke that landed mid-save.
   */
  local_id: string;
  label: string;
  description?: string | null;
  subtype?: string;
  linked_map_id?: string | null;
  data?: Record<string, unknown>;
  children: DiscoveryActivity[];
}

export interface DiscoveryMilestone {
  id?: string | null;
  local_id: string;
  name: string;
  color?: string | null;
  activities: DiscoveryActivity[];
}

/** What somebody following a process reads before its first step. */
export interface Procedure {
  purpose: string;
  /** What sets it off. */
  when: string;
  needs: string;
  owner: string;
  /** The day to make sure it is still right, as YYYY-MM-DD. */
  check_by: string | null;
  /** What starts the process: '' is somebody deciding to. */
  start_kind?: '' | 'message' | 'timer';
  /** What the circles at either end of the process map are called. */
  start_name?: string;
  end_name?: string;
  /** Who outside the organisation sends what starts it. */
  start_party?: string;
}

export interface Discovery {
  map_id: string;
  version: number;
  milestones: DiscoveryMilestone[];
  /** Activities in no milestone — usually ones added on the diagram. */
  unassigned: DiscoveryActivity[];
  /** The lanes of the process map, top first. "" is the one with no role. */
  lane_order?: string[];
  procedure?: Procedure;
  /** The diagram holds shapes or lines an outline cannot describe. */
  hand_drawn?: boolean;
  /** Pain points by step id. Working version only. */
  problems?: Record<string, Problem[]>;
}

export interface DiscoverySaveRequest {
  version: number;
  milestones: DiscoveryMilestone[];
  unassigned: DiscoveryActivity[];
  lane_order?: string[];
  procedure?: Procedure;
}

export interface DiscoverySaveResult extends Discovery {
  milestone_ids: Record<string, string>;
  activity_ids: Record<string, string>;
}

// --------------------------------------------------------------------- api

export type MapView =
  | 'discovery'
  | 'map'
  | 'procedure'
  | 'documents'
  | 'diagram'
  | 'documentation';

/**
 * What can be documented. All three answer the same questions, which is why
 * the dialog does not care which it has.
 */
export type TargetKind = 'node' | 'milestone' | 'map';

export interface PropertyDefinition {
  id: string;
  key: string;
  label: string;
  /** text | text_list | number | duration | date | choice */
  value_type: string;
  group_name: string;
  help_text: string | null;
  order_index: number;
  /** A swatch for the property's values. Only custom definitions carry one. */
  color: string | null;
  /** Values restricted to the glossary-defined set for this key. */
  enumerated: boolean;
  /** Null for the predefined set; the owning organization otherwise. */
  organization_id: string | null;
}

/** The admin listing's view — it alone still sees what has been hidden. */
export interface AdminPropertyDefinition extends PropertyDefinition {
  hidden: boolean;
}

export interface PropertyDefinitionCreate {
  label: string;
  /** text | number — the types an organization may define for itself. */
  value_type: string;
  help_text?: string | null;
  color?: string | null;
  enumerated?: boolean;
}

export interface PropertyDefinitionUpdate {
  label?: string;
  help_text?: string | null;
  color?: string | null;
  enumerated?: boolean;
  /** The one change that applies to predefined properties too. */
  hidden?: boolean;
}

/** Both halves of a process, as far as the reader may see them. */
export interface ProcessStates {
  current: { id: string; name: string } | null;
  future: { id: string; name: string } | null;
}

export interface Problem {
  id: string;
  title: string;
  description: string | null;
  /** How bad it is when it happens. */
  severity: string | null;
  /** How often it happens. Two questions, because they have two answers. */
  frequency: string | null;
  priority: string;
  status: string;
  /** On a copied map, the problem this one was copied from. */
  copied_from_id?: string | null;
}

export interface ProblemCreate {
  title: string;
  description?: string | null;
  severity?: string | null;
  frequency?: string | null;
}

export interface AttachmentSummary {
  id: string;
  kind: 'file' | 'link';
  name: string;
  url: string | null;
  content_type: string | null;
  size_bytes: number | null;
  /** True when it arrived by being pasted into the documentation editor. */
  embedded: boolean;
}

export interface LinkCreate {
  name: string;
  url: string;
}

export interface ElementDetails {
  target_kind: TargetKind;
  target_id: string;
  name: string;
  /** Keyed by property key; a list property holds a list. */
  properties: Record<string, unknown>;
  /** Work plus wait, in minutes. Derived by the server, never stored. */
  cycle_time: number | null;
  documentation: string | null;
  problems: Problem[];
  attachments: AttachmentSummary[];
}

export interface DetailsUpdate {
  properties?: Record<string, unknown>;
  documentation?: string | null;
}

export interface AttachmentQuota {
  used_bytes: number;
  limit_bytes: number;
  remaining_bytes: number;
}

/** `?published=true` when the published snapshot is wanted instead of WIP. */
function publishedQuery(published: boolean, first = true): string {
  return published ? `${first ? '?' : '&'}published=true` : '';
}

export const mapsApi = {
  list: (includeArchived = false) =>
    api.get<ProcessMap[]>(`/maps${includeArchived ? '?include_archived=true' : ''}`),
  get: (id: string) => api.get<ProcessMap>(`/maps/${id}`),
  create: (data: CreateMapRequest) => api.post<ProcessMap>('/maps', data),
  update: (id: string, data: UpdateMapRequest) => api.put<ProcessMap>(`/maps/${id}`, data),
  delete: (id: string) => api.delete<void>(`/maps/${id}`),

  getStates: (id: string) => api.get<ProcessStates>(`/maps/${id}/states`),
  /** Start a future state as a copy of this process. */
  createFutureState: (id: string) =>
    api.post<ProcessMap>(`/maps/${id}/future-state`, {}),

  getCanvas: (id: string, published = false) =>
    api.get<Canvas>(`/maps/${id}/canvas${publishedQuery(published)}`),
  saveCanvas: (id: string, data: CanvasSaveRequest) =>
    api.put<CanvasSaveResult>(`/maps/${id}/canvas`, data),

  /** Build the diagram from the outline. Deliberate: it rewrites layout. */
  createDiagram: (id: string) => api.post<ProcessMap>(`/maps/${id}/diagram`, {}),
  /** Put everything back where auto-layout says, except what is pinned. */
  resetLayout: (id: string) => api.post<ProcessMap>(`/maps/${id}/layout`, {}),

  getDiscovery: (id: string, published = false) =>
    api.get<Discovery>(`/maps/${id}/discovery${publishedQuery(published)}`),
  saveDiscovery: (id: string, data: DiscoverySaveRequest) =>
    api.put<DiscoverySaveResult>(`/maps/${id}/discovery`, data),

  getMermaid: (id: string, view: 'diagram' | 'discovery' = 'diagram', published = false) =>
    api.get<{ mermaid: string }>(
      `/maps/${id}/mermaid?view=${view}${publishedQuery(published, false)}`
    ),

  // ------------------------------------------------------------- details
  // An activity, a milestone and a process are asked the same questions, so
  // every call here takes the target kind rather than there being three sets.

  getDetails: (mapId: string, kind: TargetKind, targetId: string, published = false) =>
    api.get<ElementDetails>(
      `/maps/${mapId}/details/${kind}/${targetId}${publishedQuery(published)}`
    ),

  saveDetails: (mapId: string, kind: TargetKind, targetId: string, data: DetailsUpdate) =>
    api.put<ElementDetails>(`/maps/${mapId}/details/${kind}/${targetId}`, data),

  addProblem: (mapId: string, kind: TargetKind, targetId: string, data: ProblemCreate) =>
    api.post<Problem>(`/maps/${mapId}/details/${kind}/${targetId}/problems`, data),

  updateProblem: (mapId: string, problemId: string, data: Partial<Problem>) =>
    api.put<Problem>(`/maps/${mapId}/problems/${problemId}`, data),

  deleteProblem: (mapId: string, problemId: string) =>
    api.delete<void>(`/maps/${mapId}/problems/${problemId}`),

  addLink: (mapId: string, kind: TargetKind, targetId: string, data: LinkCreate) =>
    api.post<AttachmentSummary>(`/maps/${mapId}/details/${kind}/${targetId}/links`, data),

  uploadAttachment: (
    mapId: string,
    kind: TargetKind,
    targetId: string,
    file: File,
    embedded = false
  ) => {
    const form = new FormData();
    form.append('file', file);
    form.append('embedded', String(embedded));
    return api.upload<AttachmentSummary>(
      `/maps/${mapId}/details/${kind}/${targetId}/attachments`,
      form
    );
  },

  deleteAttachment: (mapId: string, attachmentId: string) =>
    api.delete<void>(`/maps/${mapId}/attachments/${attachmentId}`),

  /** Where an uploaded file is served from — used by <img> as well as links. */
  attachmentUrl: (mapId: string, attachmentId: string) =>
    `${API_BASE_URL}/maps/${mapId}/attachments/${attachmentId}/content`,

  getQuota: (mapId: string) => api.get<AttachmentQuota>(`/maps/${mapId}/attachments/quota`),

  propertyDefinitions: () => api.get<PropertyDefinition[]>('/property-definitions'),

  /**
   * Fold a contiguous run of work into one subprocess.
   *
   * Server-side because it rewrites nesting and the flow lines around the
   * selection in one transaction; doing it on the canvas and saving after
   * would leave a half-converted map if the save were refused.
   */
  convertToSubprocess: (id: string, nodeIds: string[], label?: string) =>
    api.post<MapNode>(`/maps/${id}/subprocess`, {
      node_ids: nodeIds,
      ...(label ? { label } : {}),
    }),

  /** Which steps in other blueprints call this one. */
  getCallers: (id: string) => api.get<Caller[]>(`/maps/${id}/callers`),

  /** Steps, systems and pain points of every process, for the list. */
  overview: () => api.get<MapOverview[]>('/maps/overview'),
};

export interface MapOverview {
  map_id: string;
  steps: number;
  /** Open ones, and how many of those are severe. */
  pain_points: number;
  severe: number;
  systems: string[];
}

export interface Caller {
  map_id: string;
  map_name: string;
  node_id: string;
  node_label: string | null;
}

// ------------------------------------------------------------ documentation

export interface DocumentedActivity {
  id: string;
  label: string;
  subtype: string;
  /** The activity number, as drawn on the diagram. */
  number: string;
  participant: string | null;
  documentation: string | null;
  properties: Record<string, unknown>;
  cycle_time: number | null;
  problems: Problem[];
  /** The notes docked to this activity on the diagram. */
  annotations: string[];
  linked_map_id: string | null;
  children: DocumentedActivity[];
}

export interface DocumentedMilestone {
  id: string;
  name: string;
  color: string | null;
  description: string | null;
  documentation: string | null;
  properties: Record<string, unknown>;
  problems: Problem[];
  activities: DocumentedActivity[];
}

export interface ProcessDocumentation {
  map_id: string;
  name: string;
  description: string | null;
  documentation: string | null;
  properties: Record<string, unknown>;
  problems: Problem[];
  milestones: DocumentedMilestone[];
  /** Activities in no milestone — usually ones added on the diagram. */
  unassigned: DocumentedActivity[];
}

export const documentationApi = {
  get: (mapId: string, published = false) =>
    api.get<ProcessDocumentation>(
      `/maps/${mapId}/documentation${publishedQuery(published)}`
    ),
};

// ------------------------------------------------------ snapshots & history

export interface Snapshot {
  id: string;
  map_id: string;
  name: string;
  /** The per-map sequence number — "Version 3" in the list. */
  version: number;
  schema_version: number;
  created_by_label: string | null;
  /** Whether this is the version viewers currently see. */
  published: boolean;
  created_at: string;
}

export interface RevisionEvent {
  id: string;
  actor_label: string;
  change_type: string;
  target_kind: string | null;
  target_id: string | null;
  target_label: string | null;
  detail: string | null;
  created_at: string;
}

export interface RevisionPage {
  events: RevisionEvent[];
  total: number;
}

export const snapshotsApi = {
  list: (mapId: string) => api.get<Snapshot[]>(`/maps/${mapId}/snapshots`),
  create: (mapId: string, name = '') =>
    api.post<Snapshot>(`/maps/${mapId}/snapshots`, { name }),
  restore: (mapId: string, snapshotId: string) =>
    api.post<Snapshot>(`/maps/${mapId}/snapshots/${snapshotId}/restore`, {}),
  publish: (mapId: string, snapshotId: string) =>
    api.post<Snapshot>(`/maps/${mapId}/snapshots/${snapshotId}/publish`, {}),
  unpublish: (mapId: string) =>
    api.post<void>(`/maps/${mapId}/snapshots/unpublish`, {}),
  remove: (mapId: string, snapshotId: string) =>
    api.delete<void>(`/maps/${mapId}/snapshots/${snapshotId}`),
};

export const revisionsApi = {
  list: (mapId: string, limit = 100, offset = 0) =>
    api.get<RevisionPage>(
      `/maps/${mapId}/revisions?limit=${limit}&offset=${offset}`
    ),
};

// ----------------------------------------------------------------- analysis

export interface LegendEntry {
  color: string;
  label: string;
}

export interface Legend {
  id: string;
  map_id: string | null;
  name: string;
  entries: LegendEntry[];
}

export interface AnalyzeValue {
  node_id: string;
  value: number | null;
  display: string | null;
}

export interface AnalyzeAttribute {
  key: string;
  label: string;
  value_type: string;
  /** Sum across the map, where summing means something. */
  total: number | null;
  max: number | null;
  values: AnalyzeValue[];
  /** Occurrence counts, where summing would be nonsense. */
  counts: { value: string; count: number }[] | null;
}

export interface Playback {
  id: string;
  name: string;
  description: string | null;
  steps: string[];
  order_index: number;
}

export const legendsApi = {
  templates: () => api.get<Legend[]>('/legends'),
  createTemplate: (name: string, entries: LegendEntry[]) =>
    api.post<Legend>('/legends', { name, entries }),
  updateTemplate: (id: string, name: string, entries: LegendEntry[]) =>
    api.put<Legend>(`/legends/${id}`, { name, entries }),
  removeTemplate: (id: string) => api.delete<void>(`/legends/${id}`),

  forMap: (mapId: string) => api.get<Legend | null>(`/maps/${mapId}/legend`),
  setForMap: (mapId: string, name: string, entries: LegendEntry[]) =>
    api.put<Legend>(`/maps/${mapId}/legend`, { name, entries }),
  clearForMap: (mapId: string) => api.delete<void>(`/maps/${mapId}/legend`),
};

export const analyzeApi = {
  get: (mapId: string, published = false) =>
    api.get<{ attributes: AnalyzeAttribute[] }>(
      `/maps/${mapId}/analyze${publishedQuery(published)}`
    ),
};

// ------------------------------------------------------ spaces & the Library

export interface Space {
  id: string;
  parent_space_id: string | null;
  name: string;
  description: string | null;
  inherit_permissions: boolean;
  archived: boolean;
  blueprint_count: number;
  tags: string[];
  /** What the caller may do here, so the UI offers only what will work. */
  can_blueprint: boolean;
  can_edit_space: boolean;
  can_manage: boolean;
}

export interface SpaceMemberEntry {
  user_id?: string | null;
  team_id?: string | null;
  builtin_group?: string | null;
  blueprint_processes: boolean;
  compose_decisions: boolean;
  edit_space: boolean;
  manage_space: boolean;
}

export interface SpaceMember extends SpaceMemberEntry {
  id: string;
  label: string;
}

export const spacesApi = {
  list: () => api.get<Space[]>('/spaces'),
  create: (name: string, parentSpaceId: string | null = null, description = '') =>
    api.post<Space>('/spaces', {
      name,
      parent_space_id: parentSpaceId,
      description: description || null,
    }),
  update: (
    id: string,
    data: { name?: string; description?: string | null; inherit_permissions?: boolean }
  ) => api.put<Space>(`/spaces/${id}`, data),
  move: (id: string, parentSpaceId: string | null) =>
    api.post<Space>(`/spaces/${id}/move`, { parent_space_id: parentSpaceId }),
  copy: (id: string, parentSpaceId: string | null = null) =>
    api.post<Space>(`/spaces/${id}/copy`, { parent_space_id: parentSpaceId }),
  archive: (id: string) => api.post<Space>(`/spaces/${id}/archive`, {}),
  restore: (id: string) => api.post<Space>(`/spaces/${id}/restore`, {}),
  remove: (id: string) => api.delete<void>(`/spaces/${id}`),

  members: (id: string) => api.get<SpaceMember[]>(`/spaces/${id}/members`),
  setMembers: (id: string, members: SpaceMemberEntry[]) =>
    api.put<SpaceMember[]>(`/spaces/${id}/members`, { members }),

  setTags: (id: string, names: string[]) =>
    api.put<string[]>(`/spaces/${id}/tags`, { names }),
};

export const mapFilingApi = {
  move: (mapId: string, spaceId: string | null) =>
    api.post<void>(`/maps/${mapId}/move`, { space_id: spaceId }),
  copy: (mapId: string, spaceId: string | null = null, name?: string) =>
    api.post<{ id: string; name: string }>(`/maps/${mapId}/copy`, {
      space_id: spaceId,
      ...(name ? { name } : {}),
    }),
  bulk: (
    action: 'move' | 'copy' | 'archive' | 'publish_current',
    mapIds: string[],
    spaceId: string | null = null
  ) =>
    api.post<{ done: number; refused: string[] }>('/maps/bulk', {
      action,
      map_ids: mapIds,
      space_id: spaceId,
    }),
  setTags: (mapId: string, names: string[]) =>
    api.put<string[]>(`/maps/${mapId}/tags`, { names }),
};

export const tagsApi = {
  suggest: (q = '') => api.get<string[]>(`/tags?q=${encodeURIComponent(q)}`),
};

export interface Group {
  id: string;
  name: string;
  description: string | null;
  member_count: number;
}

export interface GroupMember {
  user_id: string;
  email: string;
  display_name: string | null;
}

export const groupsApi = {
  list: () => api.get<Group[]>('/teams'),
  create: (name: string, description = '') =>
    api.post<Group>('/teams', { name, description: description || null }),
  update: (id: string, name: string, description = '') =>
    api.put<Group>(`/teams/${id}`, { name, description: description || null }),
  remove: (id: string) => api.delete<void>(`/teams/${id}`),
  members: (id: string) => api.get<GroupMember[]>(`/teams/${id}/members`),
  addMember: (id: string, userId: string) =>
    api.post<void>(`/teams/${id}/members/${userId}`, {}),
  removeMember: (id: string, userId: string) =>
    api.delete<void>(`/teams/${id}/members/${userId}`),
};

export interface SearchResult {
  artifact_type: 'blueprint' | 'space';
  id: string;
  name: string;
  space_id: string | null;
  space_name: string | null;
  matched_in: string[];
  status: string;
  published: boolean | null;
}

export const searchApi = {
  search: (
    q: string,
    filters: {
      types?: string;
      spaceId?: string;
      includeSubspaces?: boolean;
      status?: string;
      published?: boolean;
    } = {}
  ) => {
    const params = new URLSearchParams({ q });
    if (filters.types) params.set('types', filters.types);
    if (filters.spaceId) params.set('space_id', filters.spaceId);
    if (filters.includeSubspaces === false) params.set('include_subspaces', 'false');
    if (filters.status) params.set('status', filters.status);
    if (filters.published !== undefined)
      params.set('published', String(filters.published));
    return api.get<{ results: SearchResult[]; total: number }>(
      `/search?${params.toString()}`
    );
  },
  /** The same results as a file; the browser downloads it. */
  csvUrl: (q: string) => `${API_BASE_URL}/search?q=${encodeURIComponent(q)}&format=csv`,
};

// ------------------------------------------------------------ collaboration

export interface Comment {
  id: string;
  author_id: string | null;
  author_label: string;
  body: string;
  edited: boolean;
  created_at: string;
  replies: Comment[];
}

export const commentsApi = {
  list: (mapId: string, kind: TargetKind, targetId: string) =>
    api.get<{ threads: Comment[]; unread: number }>(
      `/maps/${mapId}/comments/${kind}/${targetId}`
    ),
  add: (
    mapId: string,
    kind: TargetKind,
    targetId: string,
    body: string,
    parentCommentId: string | null = null
  ) =>
    api.post<Comment>(`/maps/${mapId}/comments/${kind}/${targetId}`, {
      body,
      parent_comment_id: parentCommentId,
    }),
  edit: (mapId: string, commentId: string, body: string) =>
    api.put<Comment>(`/maps/${mapId}/comments/${commentId}`, { body }),
  remove: (mapId: string, commentId: string) =>
    api.delete<void>(`/maps/${mapId}/comments/${commentId}`),
  markRead: (mapId: string, kind: TargetKind, targetId: string) =>
    api.post<void>(`/maps/${mapId}/comments/${kind}/${targetId}/read`, {}),
  /** Per-element unread counts, for the canvas balloons. */
  unread: (mapId: string) =>
    api.get<Record<string, number>>(`/maps/${mapId}/comments/unread`),
};

export interface Follow {
  target_kind: 'map' | 'node';
  target_id: string;
  map_id: string;
  label: string;
}

export const followsApi = {
  list: () => api.get<Follow[]>('/follows'),
  follow: (targetKind: 'map' | 'node', targetId: string, mapId: string) =>
    api.post<void>('/follows', {
      target_kind: targetKind,
      target_id: targetId,
      map_id: mapId,
    }),
  unfollow: (targetKind: 'map' | 'node', targetId: string) =>
    api.delete<void>(`/follows/${targetKind}/${targetId}`),
};

export interface Notification {
  id: string;
  kind: 'reply' | 'comment' | 'followed_change';
  map_id: string | null;
  target_kind: string | null;
  target_id: string | null;
  actor_label: string;
  detail: string;
  read: boolean;
  created_at: string;
}

export const notificationsApi = {
  list: (limit = 50, offset = 0) =>
    api.get<{ notifications: Notification[]; unread: number }>(
      `/notifications?limit=${limit}&offset=${offset}`
    ),
  markRead: (ids: string[] | null = null) =>
    api.post<void>('/notifications/read', { ids }),
};

export interface StreamEntry {
  id: string;
  map_id: string;
  map_name: string;
  actor_label: string;
  change_type: string;
  target_kind: string | null;
  target_id: string | null;
  target_label: string | null;
  detail: string | null;
  created_at: string;
}

export const streamApi = {
  list: (
    filters: {
      followed?: boolean;
      actor?: string;
      spaceId?: string;
      limit?: number;
      offset?: number;
    } = {}
  ) => {
    const params = new URLSearchParams();
    if (filters.followed) params.set('followed', 'true');
    if (filters.actor) params.set('actor', filters.actor);
    if (filters.spaceId) params.set('space_id', filters.spaceId);
    if (filters.limit) params.set('limit', String(filters.limit));
    if (filters.offset) params.set('offset', String(filters.offset));
    const query = params.toString();
    return api.get<{ entries: StreamEntry[] }>(`/stream${query ? `?${query}` : ''}`);
  },
};

// ------------------------------------------------------------------ exports

/** Download URLs; the browser fetches with cookies, the server checks them. */
export const exportsApi = {
  wordUrl: (mapId: string, includeDiagram = false, includeLinked = false) =>
    `${API_BASE_URL}/maps/${mapId}/export/word?include_diagram=${includeDiagram}&include_linked=${includeLinked}`,
  pdfUrl: (mapId: string, includeDiagram = false, includeLinked = false) =>
    `${API_BASE_URL}/maps/${mapId}/export/pdf?include_diagram=${includeDiagram}&include_linked=${includeLinked}`,
  excelUrl: (mapId: string) => `${API_BASE_URL}/maps/${mapId}/export/excel`,
  printUrl: (
    mapId: string,
    options: {
      pageSize?: string;
      pagesWide?: number;
      numbering?: boolean;
      includeLinked?: boolean;
    } = {}
  ) => {
    const params = new URLSearchParams({
      page_size: options.pageSize ?? 'A4',
      pages_wide: String(options.pagesWide ?? 1),
      numbering: String(options.numbering ?? true),
      include_linked: String(options.includeLinked ?? false),
    });
    return `${API_BASE_URL}/maps/${mapId}/export/print?${params.toString()}`;
  },
  spaceUrl: (spaceId: string) => `${API_BASE_URL}/spaces/${spaceId}/export`,
  glossaryUrl: () => `${API_BASE_URL}/glossary/export`,
  bpmnUrl: (mapId: string) => `${API_BASE_URL}/maps/${mapId}/export/bpmn`,

  importBpmn: (file: File, spaceId: string | null = null) => {
    const form = new FormData();
    form.append('file', file);
    if (spaceId) form.append('space_id', spaceId);
    return api.upload<{ map_id: string; name: string; report: string[] }>(
      '/maps/import/bpmn',
      form
    );
  },
};

// ---------------------------------------------------------------- decisions

export interface DecisionTableColumn {
  id: string | null;
  label: string;
  input_node_id: string | null;
}

export interface DecisionRule {
  id?: string;
  considerations: Record<string, string>;
  conclusion: string;
  is_exception: boolean;
}

export interface DecisionTable {
  node_id: string;
  name: string;
  output_name: string;
  columns: DecisionTableColumn[];
  rules: DecisionRule[];
}

export const decisionsApi = {
  table: (mapId: string, nodeId: string) =>
    api.get<{ table: DecisionTable | null }>(
      `/maps/${mapId}/decisions/${nodeId}/table`
    ),
  saveTable: (
    mapId: string,
    nodeId: string,
    table: {
      name: string;
      output_name: string;
      columns: DecisionTableColumn[];
      rules: DecisionRule[];
    }
  ) =>
    api.put<{ table: DecisionTable }>(
      `/maps/${mapId}/decisions/${nodeId}/table`,
      table
    ),
  evaluate: (mapId: string, nodeId: string, inputs: Record<string, string>) =>
    api.post<{
      conclusion: string | null;
      matched_rule_id: string | null;
      used_exception: boolean;
    }>(`/maps/${mapId}/decisions/${nodeId}/table/evaluate`, { inputs }),

  taskLinks: (mapId: string, nodeId: string) =>
    api.get<{ map_id: string; name: string }[]>(
      `/maps/${mapId}/nodes/${nodeId}/decisions`
    ),
  setTaskLinks: (mapId: string, nodeId: string, decisionMapIds: string[]) =>
    api.put<{ map_id: string; name: string }[]>(
      `/maps/${mapId}/nodes/${nodeId}/decisions`,
      { decision_map_ids: decisionMapIds }
    ),
  usedBy: (decisionMapId: string) =>
    api.get<
      { map_id: string; map_name: string; node_id: string; node_label: string | null }[]
    >(`/maps/${decisionMapId}/used-by-tasks`),
};

export const playbacksApi = {
  list: (mapId: string, published = false) =>
    api.get<Playback[]>(`/maps/${mapId}/playbacks${publishedQuery(published)}`),
  create: (mapId: string, data: { name: string; description?: string | null; steps: string[] }) =>
    api.post<Playback>(`/maps/${mapId}/playbacks`, data),
  update: (mapId: string, id: string, data: { name: string; description?: string | null; steps: string[] }) =>
    api.put<Playback>(`/maps/${mapId}/playbacks/${id}`, data),
  remove: (mapId: string, id: string) =>
    api.delete<void>(`/maps/${mapId}/playbacks/${id}`),
};

// ---------------------------------------------------------------- catalogue

export type CatalogueKind = 'systems' | 'roles' | 'documents';
export type Lifecycle = 'in_use' | 'planned' | 'being_replaced' | 'retired';

/** One step that names a system, a role or a document. */
export interface CatalogueUse {
  map_id: string;
  map_name: string;
  node_id: string;
  label: string;
}

export interface CatalogueEntry {
  id: string;
  name: string;
  /** Other names people use for it. */
  aliases: string[];
  lifecycle: Lifecycle;
  description: string | null;
  added_while_mapping: boolean;
  uses: CatalogueUse[];
}

export const catalogueApi = {
  list: (kind: CatalogueKind) => api.get<CatalogueEntry[]>(`/catalogue/${kind}`),
  /** Answers with the existing entry when the name is already on the list. */
  add: (kind: CatalogueKind, name: string) =>
    api.post<CatalogueEntry>(`/catalogue/${kind}`, { name }),
  update: (
    kind: CatalogueKind,
    id: string,
    data: Partial<Pick<CatalogueEntry, 'name' | 'aliases' | 'lifecycle' | 'description'>>
  ) => api.put<CatalogueEntry>(`/catalogue/${kind}/${id}`, data),
};

// ----------------------------------------------------------------- glossary

export type GlossaryVisibility = 'when_used' | 'always' | 'preferred';

export interface GlossaryTerm {
  id: string;
  /** The property key this term was said in. */
  category: string;
  value: string;
  description: string | null;
  visibility_status: GlossaryVisibility;
  /** How many answers currently are this term. */
  used_count: number;
}

export interface GlossarySuggestion {
  value: string;
  description: string | null;
  preferred: boolean;
}

export const glossaryApi = {
  browse: () => api.get<GlossaryTerm[]>('/glossary'),

  suggest: (category: string, q = '', limit = 8) =>
    api.get<GlossarySuggestion[]>(
      `/glossary/suggest?category=${encodeURIComponent(category)}&q=${encodeURIComponent(
        q
      )}&limit=${limit}`
    ),

  add: (data: {
    category: string;
    value: string;
    description?: string | null;
    visibility_status?: GlossaryVisibility;
  }) => api.post<GlossaryTerm>('/glossary', data),

  update: (
    id: string,
    data: { description?: string | null; visibility_status?: GlossaryVisibility }
  ) => api.put<GlossaryTerm>(`/glossary/${id}`, data),

  remove: (id: string) => api.delete<void>(`/glossary/${id}`),
};

// ------------------------------------------------- property administration

export const propertiesApi = {
  /** Every definition including hidden ones, for the admin page. */
  all: () => api.get<AdminPropertyDefinition[]>('/property-definitions/all'),

  create: (data: PropertyDefinitionCreate) =>
    api.post<PropertyDefinition>('/property-definitions', data),

  update: (id: string, data: PropertyDefinitionUpdate) =>
    api.put<AdminPropertyDefinition>(`/property-definitions/${id}`, data),

  remove: (id: string) => api.delete<void>(`/property-definitions/${id}`),
};

// ---------------------------------------------------------------- auth

export interface CurrentUser {
  id: string;
  email: string;
  display_name: string | null;
  avatar_url: string | null;
  is_active: boolean;
  email_verified_at: string | null;
  created_at: string;
  // The caller's standing in their organization, so the UI can decide what to
  // offer rather than letting someone click into a 403.
  organization_id: string | null;
  organization_name: string | null;
  role: string | null;
  is_admin: boolean;
}

export interface AuthResponse {
  user: CurrentUser;
  csrf_token: string;
  email_verified: boolean;
}

export interface MessageResponse {
  message: string;
}

export const authApi = {
  me: () => api.get<CurrentUser>('/auth/me'),

  register: (email: string, password: string, displayName?: string) =>
    api.post<AuthResponse>('/auth/register', {
      email,
      password,
      display_name: displayName || null,
    }),

  login: (email: string, password: string) =>
    api.post<AuthResponse>('/auth/login', { email, password }),

  logout: () => api.post<MessageResponse>('/auth/logout', {}),

  refresh: () => api.post<AuthResponse>('/auth/refresh', {}),

  verifyEmail: (token: string) =>
    api.post<MessageResponse>('/auth/verify-email', { token }),

  resendVerification: () =>
    api.post<MessageResponse>('/auth/resend-verification', {}),

  forgotPassword: (email: string) =>
    api.post<MessageResponse>('/auth/forgot-password', { email }),

  resetPassword: (token: string, password: string) =>
    api.post<MessageResponse>('/auth/reset-password', { token, password }),

  /** Full-page navigation: the provider will not render inside fetch. */
  oauthUrl: (provider: 'google' | 'microsoft') =>
    `${API_BASE_URL}/auth/oauth/${provider}`,
};

export const usersApi = {
  me: () => api.get<CurrentUser>('/users/me'),
  update: (data: { display_name?: string | null; avatar_url?: string | null }) =>
    api.put<CurrentUser>('/users/me', data),
};

// -------------------------------------------------------- organizations

export type Role = 'editor' | 'contributor' | 'viewer';

/** Mirrors app/models/roles.py — least to most capable. */
export const ROLE_RANK: Record<Role, number> = {
  viewer: 0,
  contributor: 1,
  editor: 2,
};

export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  editor: 'Can create and change process maps',
  contributor: 'Can comment and edit element details, but not the diagram',
  viewer: 'Can read, but not change anything',
};

/** Whether `role` is at least as capable as `required`. Unknown roles rank lowest. */
export function roleAllows(role: string | undefined, required: Role): boolean {
  const rank = ROLE_RANK[role as Role];
  return rank !== undefined && rank >= ROLE_RANK[required];
}

export interface OrganizationSummary {
  id: string;
  name: string;
  slug: string;
  created_at: string;
}

export interface Member {
  user_id: string;
  email: string;
  display_name: string | null;
  role: Role;
  is_admin: boolean;
  is_active: boolean;
  email_verified: boolean;
  joined_at: string;
}

export interface Invitation {
  id: string;
  email: string;
  role: Role;
  is_admin: boolean;
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  invited_by: string;
  expires_at: string;
  created_at: string;
}

export interface InvitationPreview {
  organization_name: string;
  email: string;
  role: string;
  valid: boolean;
}

/** One organization the signed-in user belongs to. */
export interface OrganizationChoice {
  id: string;
  name: string;
  role: Role;
  is_admin: boolean;
  is_current: boolean;
}

export const organizationsApi = {
  mine: () => api.get<OrganizationChoice[]>('/organizations'),
  create: (name: string) => api.post<OrganizationSummary>('/organizations', { name }),
  switchTo: (organizationId: string) =>
    api.post<void>('/organizations/switch', { organization_id: organizationId }),

  current: () => api.get<OrganizationSummary>('/organizations/current'),
  rename: (name: string) =>
    api.put<OrganizationSummary>('/organizations/current', { name }),

  members: () => api.get<Member[]>('/organizations/current/members'),
  updateMember: (
    userId: string,
    data: { role?: Role; is_admin?: boolean; is_active?: boolean }
  ) => api.put<Member>(`/organizations/current/members/${userId}`, data),
  removeMember: (userId: string) =>
    api.delete<void>(`/organizations/current/members/${userId}`),

  invitations: () => api.get<Invitation[]>('/organizations/current/invitations'),
  invite: (email: string, role: Role, isAdmin = false) =>
    api.post<Invitation>('/organizations/current/invitations', {
      email,
      role,
      is_admin: isAdmin,
    }),
  revokeInvitation: (id: string) =>
    api.delete<void>(`/organizations/current/invitations/${id}`),

  previewInvitation: (token: string) =>
    api.get<InvitationPreview>(
      `/organizations/invitations/preview?token=${encodeURIComponent(token)}`
    ),
  acceptInvitation: (token: string) =>
    api.post<MessageResponse>('/organizations/invitations/accept', { token }),
};

// ------------------------------------------------------------- landscape

/** A part of the organisation that holds more maps: Finance, or Payables. */
export interface Area {
  id: string;
  parent_id: string | null;
  name: string;
  /** Whether the caller may add areas and processes here. */
  can_add: boolean;
  can_manage: boolean;
}

export interface LandscapeProcess {
  id: string;
  name: string;
  area_id: string | null;
  /** The process this one is a step of, when it is the level below a step. */
  parent_map_id: string | null;
  /** Sums of the working version; null for a viewer. */
  steps: number | null;
  roles: number | null;
  pain_points: number | null;
  systems: string[];
}

/** One process handing over to another, said once and drawn at both ends. */
export interface ProcessLink {
  id: string;
  from_map_id: string;
  to_map_id: string;
  what: string | null;
}

export interface Landscape {
  organization_name: string;
  can_add: boolean;
  areas: Area[];
  processes: LandscapeProcess[];
  links: ProcessLink[];
}

export const landscapeApi = {
  get: () => api.get<Landscape>('/landscape'),
  createArea: (name: string, parentId: string | null) =>
    api.post<Area>('/landscape/areas', { name, parent_id: parentId }),
  /** Every area in one place, first to last. */
  orderAreas: (parentId: string | null, areaIds: string[]) =>
    api.put<void>('/landscape/areas/order', {
      parent_id: parentId,
      area_ids: areaIds,
    }),
  /** `out`: this process hands over to the other. `in`: it picks up from it. */
  addLink: (mapId: string, direction: 'out' | 'in', otherMapId: string) =>
    api.post<ProcessLink>(`/maps/${mapId}/links`, {
      direction,
      other_map_id: otherMapId,
    }),
  updateLink: (mapId: string, linkId: string, what: string) =>
    api.put<ProcessLink>(`/maps/${mapId}/links/${linkId}`, { what }),
  removeLink: (mapId: string, linkId: string) =>
    api.delete<void>(`/maps/${mapId}/links/${linkId}`),
  /** Start the level below a step: a process of its own, named after it. */
  createBelow: (mapId: string, name: string) =>
    api.post<ProcessMap>(`/maps/${mapId}/below`, { name }),
};

// ------------------------------------------------------------- documents

/** What should happen to a document when it is finished with. */
export type DocumentEnding =
  | 'undecided'
  | 'archive_then_destroy'
  | 'archive_and_keep'
  | 'destroy';

export type DocumentPart = 'accountable' | 'consulted' | 'informed';

export interface DocumentRecord {
  id: string;
  name: string;
  description: string | null;
  needs_approval: boolean;
  ending: DocumentEnding;
  /** In the organisation's own words: "7 years". */
  keep_for: string | null;
  template_url: string | null;
  /** Parts given to roles by hand. The rest of the RACI is in the steps. */
  roles: { role: string; part: DocumentPart }[];
}

export interface DocumentStep {
  document_id: string;
  action: DocumentAction;
  status: string | null;
  map_id: string;
  node_id: string;
  label: string;
  role: string | null;
  phase_id: string | null;
}

/** Every document, and every step that touches one, in order within a process. */
export interface DocumentRegister {
  can_edit: boolean;
  documents: DocumentRecord[];
  phases: { id: string; map_id: string; name: string }[];
  steps: DocumentStep[];
}

export type DocumentChanges = Partial<
  Pick<
    DocumentRecord,
    'needs_approval' | 'ending' | 'keep_for' | 'template_url' | 'roles'
  >
>;

export const documentsApi = {
  /** `mapId` puts a future state in place of the process it would replace. */
  get: ({ mapId, published = false }: { mapId?: string; published?: boolean } = {}) => {
    const query = new URLSearchParams();
    if (mapId) query.set('map_id', mapId);
    if (published) query.set('published', 'true');
    return api.get<DocumentRegister>(`/documents${query.size ? `?${query}` : ''}`);
  },
  update: (id: string, changes: DocumentChanges) =>
    api.put<DocumentRecord>(`/documents/${id}`, changes),
};
