import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ApiError, api, mapsApi } from './api';

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

function emptyResponse(status: number) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      throw new Error('no body');
    },
  } as unknown as Response;
}

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('localStorage', {
    getItem: vi.fn(() => null),
    setItem: vi.fn(),
    removeItem: vi.fn(),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ApiError', () => {
  it('exposes the status', () => {
    expect(new ApiError(409, 'stale').status).toBe(409);
  });

  it('identifies a conflict', () => {
    expect(new ApiError(409, 'stale').isConflict).toBe(true);
    expect(new ApiError(500, 'boom').isConflict).toBe(false);
  });

  it('identifies a missing resource', () => {
    expect(new ApiError(404, 'gone').isNotFound).toBe(true);
  });

  it('is an Error, so generic handlers still catch it', () => {
    expect(new ApiError(500, 'boom')).toBeInstanceOf(Error);
  });
});

describe('request', () => {
  it('sends JSON content type', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }));

    await api.get('/things');

    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers['Content-Type']).toBe('application/json');
  });

  it('attaches a bearer token when one is stored', async () => {
    vi.stubGlobal('localStorage', { getItem: vi.fn(() => 'tok') });
    fetchMock.mockResolvedValue(jsonResponse({}));

    await api.get('/things');

    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer tok');
  });

  it('omits the header when no token is stored', async () => {
    fetchMock.mockResolvedValue(jsonResponse({}));

    await api.get('/things');

    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBeUndefined();
  });

  it('throws ApiError carrying the status and detail', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ detail: 'Stale canvas' }, 409));

    await expect(api.get('/things')).rejects.toMatchObject({
      status: 409,
      message: 'Stale canvas',
    });
  });

  it('falls back to a status message when the body has no detail', async () => {
    fetchMock.mockResolvedValue(emptyResponse(500));

    await expect(api.get('/things')).rejects.toThrow('Request failed (500)');
  });

  it('returns undefined for 204 rather than parsing an empty body', async () => {
    fetchMock.mockResolvedValue(emptyResponse(204));

    await expect(api.delete('/things/1')).resolves.toBeUndefined();
  });

  it('serialises the body on POST', async () => {
    fetchMock.mockResolvedValue(jsonResponse({}));

    await api.post('/things', { name: 'x' });

    const [, init] = fetchMock.mock.calls[0];
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ name: 'x' });
  });
});

describe('mapsApi', () => {
  beforeEach(() => fetchMock.mockResolvedValue(jsonResponse({})));

  it('lists maps without a trailing slash', async () => {
    await mapsApi.list();

    expect(fetchMock.mock.calls[0][0]).toMatch(/\/maps$/);
  });

  it('reads a canvas', async () => {
    await mapsApi.getCanvas('abc');

    expect(fetchMock.mock.calls[0][0]).toMatch(/\/maps\/abc\/canvas$/);
  });

  it('saves a canvas with PUT', async () => {
    await mapsApi.saveCanvas('abc', { version: 2, swimlanes: [], nodes: [], edges: [] });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/maps\/abc\/canvas$/);
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body).version).toBe(2);
  });

  it('surfaces a stale save as a conflict', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ detail: 'Stale canvas' }, 409));

    const failure = mapsApi.saveCanvas('abc', {
      version: 1,
      swimlanes: [],
      nodes: [],
      edges: [],
    });

    await expect(failure).rejects.toSatisfy((e: unknown) => e instanceof ApiError && e.isConflict);
  });

  it('deletes a map', async () => {
    fetchMock.mockResolvedValue(emptyResponse(204));

    await mapsApi.delete('abc');

    expect(fetchMock.mock.calls[0][1].method).toBe('DELETE');
  });
});
