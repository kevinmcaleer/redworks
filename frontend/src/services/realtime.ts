// Deliberately not imported from './api': tests mock that module wholesale,
// and the socket layer must keep working however the HTTP layer is doubled.
const API_BASE_URL = import.meta.env.VITE_API_URL || '/api';

/**
 * The client's single WebSocket: connect once, hear everything.
 *
 * Messages are signals, not state — every handler responds by refetching
 * through the permission-checked HTTP API, so a lost socket only means being
 * as stale as a page that never connected. Reconnection backs off and
 * resubscribes; nothing else needs to know it happened.
 */
export interface RealtimeMessage {
  type: string;
  [key: string]: unknown;
}

type Handler = (message: RealtimeMessage) => void;

const listeners = new Set<Handler>();
let socket: WebSocket | null = null;
let wantedMapId: string | null = null;
let retryDelay = 1000;

function wsUrl(): string {
  // The base is usually relative (the API lives on the app's own origin), so
  // it is resolved against the page before the scheme is swapped — the
  // WebSocket constructor does not accept a relative URL everywhere.
  const base = new URL(API_BASE_URL, window.location.href);
  base.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${base.href.replace(/\/api\/?$/, '')}/api/ws`;
}

function send(message: Record<string, unknown>): void {
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(message));
  }
}

export function ensureConnected(): void {
  // jsdom and SSR have no WebSocket; everything then simply polls on load.
  if (typeof WebSocket === 'undefined') return;
  if (socket && socket.readyState <= WebSocket.OPEN) return;

  socket = new WebSocket(wsUrl());

  socket.onopen = () => {
    retryDelay = 1000;
    if (wantedMapId) send({ type: 'subscribe', map_id: wantedMapId });
  };

  socket.onmessage = (event) => {
    let message: RealtimeMessage;
    try {
      message = JSON.parse(event.data as string) as RealtimeMessage;
    } catch {
      return;
    }
    for (const handler of listeners) handler(message);
  };

  socket.onclose = () => {
    socket = null;
    window.setTimeout(ensureConnected, retryDelay);
    retryDelay = Math.min(retryDelay * 2, 15000);
  };
}

/** Hear every message; returns the unsubscribe. */
export function onMessage(handler: Handler): () => void {
  listeners.add(handler);
  ensureConnected();
  return () => {
    listeners.delete(handler);
  };
}

/** Join a blueprint's channel: presence in, change signals out. */
export function watchMap(mapId: string): void {
  wantedMapId = mapId;
  ensureConnected();
  send({ type: 'subscribe', map_id: mapId });
}

export function unwatchMap(): void {
  wantedMapId = null;
  send({ type: 'unsubscribe' });
}

/** Tell the room what this editor has selected. */
export function sendSelection(nodeIds: string[]): void {
  send({ type: 'selection', node_ids: nodeIds });
}

export interface PresencePerson {
  user_id: string;
  label: string;
  color: string;
  selection: string[];
}
