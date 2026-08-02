const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000/api';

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
}

async function request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const token = localStorage.getItem('token');

  const headers: HeadersInit = {
    'Content-Type': 'application/json',
    ...(token && { Authorization: `Bearer ${token}` }),
    ...options.headers,
  };

  const response = await fetch(`${API_BASE_URL}${endpoint}`, { ...options, headers });

  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new ApiError(response.status, body.detail || `Request failed (${response.status})`);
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
  created_by: string;
  name: string;
  description: string | null;
  version: number;
  status: MapStatus;
  created_at: string;
  updated_at: string;
}

export interface MapNode {
  id: string;
  map_id: string;
  swimlane_id: string | null;
  linked_map_id: string | null;
  type: string;
  label: string | null;
  description: string | null;
  position_x: number;
  position_y: number;
  width: number | null;
  height: number | null;
  data: Record<string, unknown>;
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

export interface Canvas {
  map_id: string;
  version: number;
  swimlanes: Swimlane[];
  nodes: MapNode[];
  edges: MapEdge[];
}

export interface CreateMapRequest {
  name: string;
  description?: string | null;
  team_id?: string | null;
  parent_map_id?: string | null;
}

export interface UpdateMapRequest {
  name?: string;
  description?: string | null;
  status?: MapStatus;
}

// The canvas save is a full replace. The client supplies its own local ids and
// the server returns the mapping it assigned, so one round trip is enough to
// reconcile. Edges and swimlane assignments reference those local ids.

export interface CanvasSaveNode {
  local_id: string;
  type: string;
  label?: string | null;
  description?: string | null;
  position_x: number;
  position_y: number;
  width?: number | null;
  height?: number | null;
  swimlane_local_id?: string | null;
  data?: Record<string, unknown>;
}

export interface CanvasSaveEdge {
  local_id: string;
  source_local_id: string;
  target_local_id: string;
  label?: string | null;
  edge_type?: string;
  waypoints?: unknown[];
}

export interface CanvasSaveSwimlane {
  local_id: string;
  name: string;
  role?: string | null;
  color?: string | null;
  order_index?: number;
}

export interface CanvasSaveRequest {
  version: number;
  swimlanes: CanvasSaveSwimlane[];
  nodes: CanvasSaveNode[];
  edges: CanvasSaveEdge[];
}

export interface CanvasSaveResult {
  map_id: string;
  version: number;
  swimlane_ids: Record<string, string>;
  node_ids: Record<string, string>;
  edge_ids: Record<string, string>;
}

// --------------------------------------------------------------------- api

export const mapsApi = {
  list: () => api.get<ProcessMap[]>('/maps'),
  get: (id: string) => api.get<ProcessMap>(`/maps/${id}`),
  create: (data: CreateMapRequest) => api.post<ProcessMap>('/maps', data),
  update: (id: string, data: UpdateMapRequest) => api.put<ProcessMap>(`/maps/${id}`, data),
  delete: (id: string) => api.delete<void>(`/maps/${id}`),

  getCanvas: (id: string) => api.get<Canvas>(`/maps/${id}/canvas`),
  saveCanvas: (id: string, data: CanvasSaveRequest) =>
    api.put<CanvasSaveResult>(`/maps/${id}/canvas`, data),
  getMermaid: (id: string) => api.get<{ mermaid: string }>(`/maps/${id}/mermaid`),
};

export const usersApi = {
  me: () => api.get<{ id: string; email: string; display_name: string | null }>('/users/me'),
};
