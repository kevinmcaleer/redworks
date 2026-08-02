import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  ApiError,
  api,
  authApi,
  formatErrorDetail,
  mapsApi,
  readCsrfToken,
  setUnauthenticatedHandler,
} from './api';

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
  setUnauthenticatedHandler(null);
});

afterEach(() => {
  vi.unstubAllGlobals();
  setUnauthenticatedHandler(null);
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

  it('identifies a lost session', () => {
    expect(new ApiError(401, 'nope').isUnauthenticated).toBe(true);
    expect(new ApiError(403, 'nope').isUnauthenticated).toBe(false);
  });

  it('identifies a refusal', () => {
    expect(new ApiError(403, 'unverified').isForbidden).toBe(true);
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

  it('sends cookies, because the session is httpOnly', async () => {
    fetchMock.mockResolvedValue(jsonResponse({}));

    await api.get('/things');

    expect(fetchMock.mock.calls[0][1].credentials).toBe('include');
  });

  it('never sends an Authorization header — there is no token to read', async () => {
    fetchMock.mockResolvedValue(jsonResponse({}));

    await api.get('/things');

    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBeUndefined();
  });

  it('reads no CSRF token outside a browser', () => {
    expect(readCsrfToken()).toBeNull();
  });

  it('omits the CSRF header on a safe method', async () => {
    fetchMock.mockResolvedValue(jsonResponse({}));

    await api.get('/things');

    expect(fetchMock.mock.calls[0][1].headers['X-CSRF-Token']).toBeUndefined();
  });

  it('notifies the app when the session is gone', async () => {
    const handler = vi.fn();
    setUnauthenticatedHandler(handler);
    fetchMock.mockResolvedValue(jsonResponse({ detail: 'Not authenticated' }, 401));

    await expect(api.get('/maps')).rejects.toBeInstanceOf(ApiError);

    expect(handler).toHaveBeenCalled();
  });

  it('does not treat a failed sign-in as a lost session', async () => {
    const handler = vi.fn();
    setUnauthenticatedHandler(handler);
    fetchMock.mockResolvedValue(jsonResponse({ detail: 'Incorrect email' }, 401));

    await expect(authApi.login('a@b.test', 'wrong')).rejects.toBeInstanceOf(ApiError);

    expect(handler).not.toHaveBeenCalled();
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

  it('renders a FastAPI validation error readably', async () => {
    // `detail` is a list here, not a string; naive interpolation printed
    // "[object Object]" to the user.
    fetchMock.mockResolvedValue(
      jsonResponse(
        {
          detail: [
            {
              type: 'value_error',
              loc: ['body', 'email'],
              msg: 'value is not a valid email address',
            },
          ],
        },
        422
      )
    );

    await expect(api.post('/auth/register', {})).rejects.toThrow(
      'email: value is not a valid email address'
    );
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


describe('formatErrorDetail', () => {
  it('passes a plain string through', () => {
    expect(formatErrorDetail('Stale canvas', 409)).toBe('Stale canvas');
  });

  it('names the offending field', () => {
    expect(
      formatErrorDetail([{ loc: ['body', 'password'], msg: 'too short' }], 422)
    ).toBe('password: too short');
  });

  it('joins several issues', () => {
    const detail = [
      { loc: ['body', 'email'], msg: 'invalid' },
      { loc: ['body', 'password'], msg: 'too short' },
    ];

    expect(formatErrorDetail(detail, 422)).toBe(
      'email: invalid; password: too short'
    );
  });

  it('copes with an issue that names no field', () => {
    expect(formatErrorDetail([{ msg: 'something went wrong' }], 422)).toBe(
      'something went wrong'
    );
  });

  it('falls back on an empty or unrecognised body', () => {
    expect(formatErrorDetail(undefined, 500)).toBe('Request failed (500)');
    expect(formatErrorDetail([], 422)).toBe('Request failed (422)');
    expect(formatErrorDetail({ nope: true }, 400)).toBe('Request failed (400)');
  });
});

describe('authApi', () => {
  beforeEach(() => fetchMock.mockResolvedValue(jsonResponse({})));

  it('posts credentials to login', async () => {
    await authApi.login('kev@example.com', 'secret');

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/auth\/login$/);
    expect(JSON.parse(init.body)).toEqual({
      email: 'kev@example.com',
      password: 'secret',
    });
  });

  it('sends a null display name when none is given', async () => {
    await authApi.register('kev@example.com', 'secret');

    expect(JSON.parse(fetchMock.mock.calls[0][1].body).display_name).toBeNull();
  });

  it('builds a full-page OAuth url', () => {
    expect(authApi.oauthUrl('google')).toMatch(/\/auth\/oauth\/google$/);
  });

  it('posts the reset token and new password', async () => {
    await authApi.resetPassword('tok', 'a new password');

    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      token: 'tok',
      password: 'a new password',
    });
  });
});
