const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000/api';

async function request<T>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  const token = localStorage.getItem('token');

  const headers: HeadersInit = {
    'Content-Type': 'application/json',
    ...(token && { Authorization: `Bearer ${token}` }),
    ...options.headers,
  };

  const response = await fetch(`${API_BASE_URL}${endpoint}`, {
    ...options,
    headers,
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.detail || 'An error occurred');
  }

  return response.json();
}

export const api = {
  get: <T>(endpoint: string) => request<T>(endpoint),

  post: <T>(endpoint: string, data: unknown) =>
    request<T>(endpoint, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  put: <T>(endpoint: string, data: unknown) =>
    request<T>(endpoint, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  delete: <T>(endpoint: string) =>
    request<T>(endpoint, { method: 'DELETE' }),
};

// Auth API
export const authApi = {
  login: (email: string, password: string) =>
    api.post<{ access_token: string }>('/auth/login', { email, password }),

  register: (email: string, password: string, displayName: string) =>
    api.post<{ access_token: string }>('/auth/register', {
      email,
      password,
      display_name: displayName,
    }),

  refresh: () => api.post<{ access_token: string }>('/auth/refresh', {}),
};

// Process Maps API
export const mapsApi = {
  list: () => api.get<ProcessMap[]>('/maps'),
  get: (id: string) => api.get<ProcessMapDetail>(`/maps/${id}`),
  create: (data: CreateMapRequest) => api.post<ProcessMap>('/maps', data),
  update: (id: string, data: UpdateMapRequest) => api.put<ProcessMap>(`/maps/${id}`, data),
  delete: (id: string) => api.delete(`/maps/${id}`),
};

// Types
export interface ProcessMap {
  id: string;
  name: string;
  description?: string;
  status: 'draft' | 'published' | 'archived';
  created_at: string;
  updated_at: string;
}

export interface ProcessMapDetail extends ProcessMap {
  nodes: MapNode[];
  edges: MapEdge[];
  swimlanes: Swimlane[];
}

export interface MapNode {
  id: string;
  type: string;
  label: string;
  position_x: number;
  position_y: number;
  swimlane_id?: string;
  data: Record<string, unknown>;
}

export interface MapEdge {
  id: string;
  source_node_id: string;
  target_node_id: string;
  label?: string;
  edge_type: string;
}

export interface Swimlane {
  id: string;
  name: string;
  role?: string;
  color?: string;
  order_index: number;
}

export interface CreateMapRequest {
  name: string;
  description?: string;
  organization_id: string;
  team_id?: string;
}

export interface UpdateMapRequest {
  name?: string;
  description?: string;
  status?: 'draft' | 'published' | 'archived';
}
