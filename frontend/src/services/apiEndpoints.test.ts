/**
 * Coverage for the API namespaces beyond auth and maps.
 *
 * These are thin wrappers over `request`, so the thing worth pinning down is
 * the contract each one claims: the path it hits, the verb it uses, and the
 * shape it puts on the wire. A wrapper that quietly changes any of those
 * breaks a screen without breaking a type.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  analyzeApi,
  commentsApi,
  decisionsApi,
  documentationApi,
  documentsApi,
  exportsApi,
  followsApi,
  glossaryApi,
  groupsApi,
  legendsApi,
  mapFilingApi,
  notificationsApi,
  organizationsApi,
  playbacksApi,
  propertiesApi,
  revisionsApi,
  ROLE_DESCRIPTIONS,
  ROLE_RANK,
  roleAllows,
  searchApi,
  snapshotsApi,
  spacesApi,
  streamApi,
  tagsApi,
  usersApi,
} from './api';

const fetchMock = vi.fn();

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

/** The path the last call hit, with the base URL stripped off. */
function lastPath(): string {
  const url = fetchMock.mock.calls[fetchMock.mock.calls.length - 1][0] as string;
  return url.replace(/^.*\/api/, '');
}

function lastInit(): RequestInit & { headers: Record<string, string> } {
  return fetchMock.mock.calls[fetchMock.mock.calls.length - 1][1];
}

function lastBody(): Record<string, unknown> {
  return JSON.parse(lastInit().body as string);
}

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(jsonResponse({}));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('documentationApi', () => {
  it('reads the documentation for a map', async () => {
    await documentationApi.get('m1');

    expect(lastPath()).toBe('/maps/m1/documentation');
  });

  it('asks for the published version when told to', async () => {
    await documentationApi.get('m1', true);

    expect(lastPath()).toBe('/maps/m1/documentation?published=true');
  });
});

describe('snapshotsApi', () => {
  it('lists a map’s snapshots', async () => {
    await snapshotsApi.list('m1');

    expect(lastPath()).toBe('/maps/m1/snapshots');
  });

  it('creates a snapshot, defaulting the name to empty', async () => {
    await snapshotsApi.create('m1');

    expect(lastInit().method).toBe('POST');
    expect(lastBody()).toEqual({ name: '' });
  });

  it('creates a named snapshot', async () => {
    await snapshotsApi.create('m1', 'Before the rewrite');

    expect(lastBody()).toEqual({ name: 'Before the rewrite' });
  });

  it('restores a snapshot', async () => {
    await snapshotsApi.restore('m1', 's1');

    expect(lastPath()).toBe('/maps/m1/snapshots/s1/restore');
    expect(lastInit().method).toBe('POST');
  });

  it('publishes a snapshot', async () => {
    await snapshotsApi.publish('m1', 's1');

    expect(lastPath()).toBe('/maps/m1/snapshots/s1/publish');
  });

  it('unpublishes at the map level, not the snapshot', async () => {
    await snapshotsApi.unpublish('m1');

    expect(lastPath()).toBe('/maps/m1/snapshots/unpublish');
  });

  it('deletes a snapshot', async () => {
    await snapshotsApi.remove('m1', 's1');

    expect(lastPath()).toBe('/maps/m1/snapshots/s1');
    expect(lastInit().method).toBe('DELETE');
  });
});

describe('revisionsApi', () => {
  it('pages with sensible defaults', async () => {
    await revisionsApi.list('m1');

    expect(lastPath()).toBe('/maps/m1/revisions?limit=100&offset=0');
  });

  it('takes an explicit page', async () => {
    await revisionsApi.list('m1', 25, 50);

    expect(lastPath()).toBe('/maps/m1/revisions?limit=25&offset=50');
  });
});

describe('legendsApi', () => {
  const entries = [{ color: '#ff0000', label: 'Problem' }];

  it('lists the org-wide templates', async () => {
    await legendsApi.templates();

    expect(lastPath()).toBe('/legends');
  });

  it('creates a template', async () => {
    await legendsApi.createTemplate('Risk', entries);

    expect(lastInit().method).toBe('POST');
    expect(lastBody()).toEqual({ name: 'Risk', entries });
  });

  it('updates a template', async () => {
    await legendsApi.updateTemplate('l1', 'Risk', entries);

    expect(lastPath()).toBe('/legends/l1');
    expect(lastInit().method).toBe('PUT');
  });

  it('removes a template', async () => {
    await legendsApi.removeTemplate('l1');

    expect(lastInit().method).toBe('DELETE');
  });

  it('reads the legend attached to one map', async () => {
    await legendsApi.forMap('m1');

    expect(lastPath()).toBe('/maps/m1/legend');
  });

  it('sets a map’s legend', async () => {
    await legendsApi.setForMap('m1', 'Risk', entries);

    expect(lastInit().method).toBe('PUT');
    expect(lastBody()).toEqual({ name: 'Risk', entries });
  });

  it('clears a map’s legend', async () => {
    await legendsApi.clearForMap('m1');

    expect(lastPath()).toBe('/maps/m1/legend');
    expect(lastInit().method).toBe('DELETE');
  });
});

describe('analyzeApi', () => {
  it('reads the analysis for the working copy', async () => {
    await analyzeApi.get('m1');

    expect(lastPath()).toBe('/maps/m1/analyze');
  });

  it('reads it for the published version', async () => {
    await analyzeApi.get('m1', true);

    expect(lastPath()).toBe('/maps/m1/analyze?published=true');
  });
});

describe('spacesApi', () => {
  it('lists spaces', async () => {
    await spacesApi.list();

    expect(lastPath()).toBe('/spaces');
  });

  it('creates a top-level space, sending null rather than an empty description', async () => {
    await spacesApi.create('Finance');

    expect(lastBody()).toEqual({
      name: 'Finance',
      parent_space_id: null,
      description: null,
    });
  });

  it('creates a nested space with a description', async () => {
    await spacesApi.create('Payments', 'parent-1', 'Card rails');

    expect(lastBody()).toEqual({
      name: 'Payments',
      parent_space_id: 'parent-1',
      description: 'Card rails',
    });
  });

  it('updates only the fields it is given', async () => {
    await spacesApi.update('s1', { inherit_permissions: false });

    expect(lastPath()).toBe('/spaces/s1');
    expect(lastBody()).toEqual({ inherit_permissions: false });
  });

  it('moves a space under a new parent', async () => {
    await spacesApi.move('s1', 'p1');

    expect(lastPath()).toBe('/spaces/s1/move');
    expect(lastBody()).toEqual({ parent_space_id: 'p1' });
  });

  it('moves a space to the top level with an explicit null', async () => {
    await spacesApi.move('s1', null);

    expect(lastBody()).toEqual({ parent_space_id: null });
  });

  it('copies a space', async () => {
    await spacesApi.copy('s1');

    expect(lastPath()).toBe('/spaces/s1/copy');
    expect(lastBody()).toEqual({ parent_space_id: null });
  });

  it('archives and restores', async () => {
    await spacesApi.archive('s1');
    expect(lastPath()).toBe('/spaces/s1/archive');

    await spacesApi.restore('s1');
    expect(lastPath()).toBe('/spaces/s1/restore');
  });

  it('deletes a space', async () => {
    await spacesApi.remove('s1');

    expect(lastInit().method).toBe('DELETE');
  });

  it('reads members', async () => {
    await spacesApi.members('s1');

    expect(lastPath()).toBe('/spaces/s1/members');
  });

  it('replaces the whole member list in one PUT', async () => {
    const members = [
      {
        user_id: 'u1',
        blueprint_processes: true,
        compose_decisions: false,
        edit_space: false,
        manage_space: false,
      },
    ];

    await spacesApi.setMembers('s1', members);

    expect(lastInit().method).toBe('PUT');
    expect(lastBody()).toEqual({ members });
  });

  it('sets tags', async () => {
    await spacesApi.setTags('s1', ['finance']);

    expect(lastPath()).toBe('/spaces/s1/tags');
    expect(lastBody()).toEqual({ names: ['finance'] });
  });
});

describe('mapFilingApi', () => {
  it('moves a map into a space', async () => {
    await mapFilingApi.move('m1', 's1');

    expect(lastPath()).toBe('/maps/m1/move');
    expect(lastBody()).toEqual({ space_id: 's1' });
  });

  it('unfiles a map with an explicit null', async () => {
    await mapFilingApi.move('m1', null);

    expect(lastBody()).toEqual({ space_id: null });
  });

  it('copies without renaming when no name is given', async () => {
    await mapFilingApi.copy('m1');

    // The key is omitted entirely rather than sent as undefined, so the
    // server keeps its own "Copy of…" naming.
    expect(lastBody()).toEqual({ space_id: null });
  });

  it('copies under a new name', async () => {
    await mapFilingApi.copy('m1', 's1', 'Renamed');

    expect(lastBody()).toEqual({ space_id: 's1', name: 'Renamed' });
  });

  it('acts on many maps at once', async () => {
    await mapFilingApi.bulk('archive', ['m1', 'm2']);

    expect(lastPath()).toBe('/maps/bulk');
    expect(lastBody()).toEqual({
      action: 'archive',
      map_ids: ['m1', 'm2'],
      space_id: null,
    });
  });

  it('sets a map’s tags', async () => {
    await mapFilingApi.setTags('m1', ['core']);

    expect(lastPath()).toBe('/maps/m1/tags');
  });
});

describe('tagsApi', () => {
  it('suggests against an empty prefix by default', async () => {
    await tagsApi.suggest();

    expect(lastPath()).toBe('/tags?q=');
  });

  it('escapes the query so a tag with punctuation still matches', async () => {
    await tagsApi.suggest('a&b c');

    expect(lastPath()).toBe('/tags?q=a%26b%20c');
  });
});

describe('groupsApi', () => {
  it('lists groups from the teams endpoint', async () => {
    // User groups are teams on the server; the UI calls them groups.
    await groupsApi.list();

    expect(lastPath()).toBe('/teams');
  });

  it('creates a group, nulling an empty description', async () => {
    await groupsApi.create('Ops');

    expect(lastBody()).toEqual({ name: 'Ops', description: null });
  });

  it('creates a group with a description', async () => {
    await groupsApi.create('Ops', 'Runs the thing');

    expect(lastBody()).toEqual({ name: 'Ops', description: 'Runs the thing' });
  });

  it('updates a group', async () => {
    await groupsApi.update('g1', 'Ops');

    expect(lastPath()).toBe('/teams/g1');
    expect(lastInit().method).toBe('PUT');
  });

  it('removes a group', async () => {
    await groupsApi.remove('g1');

    expect(lastInit().method).toBe('DELETE');
  });

  it('lists members', async () => {
    await groupsApi.members('g1');

    expect(lastPath()).toBe('/teams/g1/members');
  });

  it('adds and removes a member by id', async () => {
    await groupsApi.addMember('g1', 'u1');
    expect(lastPath()).toBe('/teams/g1/members/u1');
    expect(lastInit().method).toBe('POST');

    await groupsApi.removeMember('g1', 'u1');
    expect(lastInit().method).toBe('DELETE');
  });
});

describe('searchApi', () => {
  it('sends the bare query when no filters are set', async () => {
    await searchApi.search('invoice');

    expect(lastPath()).toBe('/search?q=invoice');
  });

  it('adds each filter it is given', async () => {
    await searchApi.search('invoice', {
      types: 'blueprint',
      spaceId: 's1',
      status: 'published',
      published: true,
    });

    const path = lastPath();
    expect(path).toContain('types=blueprint');
    expect(path).toContain('space_id=s1');
    expect(path).toContain('status=published');
    expect(path).toContain('published=true');
  });

  it('only sends include_subspaces when it is being turned off', async () => {
    // The server already defaults to including them, so sending it when true
    // would be noise.
    await searchApi.search('x', { includeSubspaces: true });
    expect(lastPath()).not.toContain('include_subspaces');

    await searchApi.search('x', { includeSubspaces: false });
    expect(lastPath()).toContain('include_subspaces=false');
  });

  it('distinguishes published=false from unset', async () => {
    await searchApi.search('x', { published: false });

    expect(lastPath()).toContain('published=false');
  });

  it('builds a csv download url', () => {
    expect(searchApi.csvUrl('a b')).toMatch(/\/search\?q=a%20b&format=csv$/);
  });
});

describe('commentsApi', () => {
  it('lists a thread for one element', async () => {
    await commentsApi.list('m1', 'node', 'n1');

    expect(lastPath()).toBe('/maps/m1/comments/node/n1');
  });

  it('adds a top-level comment with a null parent', async () => {
    await commentsApi.add('m1', 'node', 'n1', 'Looks wrong');

    expect(lastBody()).toEqual({ body: 'Looks wrong', parent_comment_id: null });
  });

  it('adds a reply', async () => {
    await commentsApi.add('m1', 'map', 'm1', 'Agreed', 'c1');

    expect(lastBody()).toEqual({ body: 'Agreed', parent_comment_id: 'c1' });
  });

  it('edits by comment id, not by element', async () => {
    await commentsApi.edit('m1', 'c1', 'Reworded');

    expect(lastPath()).toBe('/maps/m1/comments/c1');
    expect(lastInit().method).toBe('PUT');
  });

  it('removes a comment', async () => {
    await commentsApi.remove('m1', 'c1');

    expect(lastInit().method).toBe('DELETE');
  });

  it('marks a thread read', async () => {
    await commentsApi.markRead('m1', 'milestone', 'ms1');

    expect(lastPath()).toBe('/maps/m1/comments/milestone/ms1/read');
  });

  it('fetches per-element unread counts in one call', async () => {
    await commentsApi.unread('m1');

    expect(lastPath()).toBe('/maps/m1/comments/unread');
  });
});

describe('followsApi', () => {
  it('lists what the caller follows', async () => {
    await followsApi.list();

    expect(lastPath()).toBe('/follows');
  });

  it('follows an element, recording which map it belongs to', async () => {
    await followsApi.follow('node', 'n1', 'm1');

    expect(lastBody()).toEqual({
      target_kind: 'node',
      target_id: 'n1',
      map_id: 'm1',
    });
  });

  it('unfollows by kind and id in the path', async () => {
    await followsApi.unfollow('map', 'm1');

    expect(lastPath()).toBe('/follows/map/m1');
    expect(lastInit().method).toBe('DELETE');
  });
});

describe('notificationsApi', () => {
  it('pages with defaults', async () => {
    await notificationsApi.list();

    expect(lastPath()).toBe('/notifications?limit=50&offset=0');
  });

  it('takes an explicit page', async () => {
    await notificationsApi.list(10, 20);

    expect(lastPath()).toBe('/notifications?limit=10&offset=20');
  });

  it('marks everything read by sending a null id list', async () => {
    await notificationsApi.markRead();

    expect(lastBody()).toEqual({ ids: null });
  });

  it('marks specific notifications read', async () => {
    await notificationsApi.markRead(['n1', 'n2']);

    expect(lastBody()).toEqual({ ids: ['n1', 'n2'] });
  });
});

describe('streamApi', () => {
  it('asks for the unfiltered stream without a stray question mark', async () => {
    await streamApi.list();

    expect(lastPath()).toBe('/stream');
  });

  it('filters to followed items', async () => {
    await streamApi.list({ followed: true });

    expect(lastPath()).toBe('/stream?followed=true');
  });

  it('carries actor, space and paging', async () => {
    await streamApi.list({ actor: 'u1', spaceId: 's1', limit: 10, offset: 5 });

    const path = lastPath();
    expect(path).toContain('actor=u1');
    expect(path).toContain('space_id=s1');
    expect(path).toContain('limit=10');
    expect(path).toContain('offset=5');
  });
});

describe('exportsApi', () => {
  it('builds a Word url with both toggles off by default', () => {
    expect(exportsApi.wordUrl('m1')).toMatch(
      /\/maps\/m1\/export\/word\?include_diagram=false&include_linked=false$/
    );
  });

  it('carries the Word toggles when set', () => {
    expect(exportsApi.wordUrl('m1', true, true)).toContain(
      'include_diagram=true&include_linked=true'
    );
  });

  it('builds a PDF url', () => {
    expect(exportsApi.pdfUrl('m1')).toContain('/maps/m1/export/pdf?');
  });

  it('builds an Excel url, which takes no options', () => {
    expect(exportsApi.excelUrl('m1')).toMatch(/\/maps\/m1\/export\/excel$/);
  });

  it('defaults the print url to a single A4 page with numbering', () => {
    const url = exportsApi.printUrl('m1');

    expect(url).toContain('page_size=A4');
    expect(url).toContain('pages_wide=1');
    expect(url).toContain('numbering=true');
    expect(url).toContain('include_linked=false');
  });

  it('takes explicit print options', () => {
    const url = exportsApi.printUrl('m1', {
      pageSize: 'A3',
      pagesWide: 2,
      numbering: false,
      includeLinked: true,
    });

    expect(url).toContain('page_size=A3');
    expect(url).toContain('pages_wide=2');
    expect(url).toContain('numbering=false');
    expect(url).toContain('include_linked=true');
  });

  it('builds space, glossary and BPMN urls', () => {
    expect(exportsApi.spaceUrl('s1')).toMatch(/\/spaces\/s1\/export$/);
    expect(exportsApi.glossaryUrl()).toMatch(/\/glossary\/export$/);
    expect(exportsApi.bpmnUrl('m1')).toMatch(/\/maps\/m1\/export\/bpmn$/);
  });

  it('uploads a BPMN file as multipart, without forcing a content type', async () => {
    const file = new File(['<definitions/>'], 'process.bpmn');

    await exportsApi.importBpmn(file);

    expect(lastPath()).toBe('/maps/import/bpmn');
    expect(lastInit().body).toBeInstanceOf(FormData);
    // The boundary is the browser's to generate; setting it here would
    // produce a body the server cannot parse.
    expect(lastInit().headers['Content-Type']).toBeUndefined();
  });

  it('includes the destination space when importing into one', async () => {
    const file = new File(['<definitions/>'], 'process.bpmn');

    await exportsApi.importBpmn(file, 's1');

    expect((lastInit().body as FormData).get('space_id')).toBe('s1');
  });
});

describe('decisionsApi', () => {
  it('reads a decision table', async () => {
    await decisionsApi.table('m1', 'n1');

    expect(lastPath()).toBe('/maps/m1/decisions/n1/table');
  });

  it('saves a table wholesale', async () => {
    const table = {
      name: 'Discount',
      output_name: 'Rate',
      columns: [],
      rules: [],
    };

    await decisionsApi.saveTable('m1', 'n1', table);

    expect(lastInit().method).toBe('PUT');
    expect(lastBody()).toEqual(table);
  });

  it('evaluates a table against inputs', async () => {
    await decisionsApi.evaluate('m1', 'n1', { tier: 'gold' });

    expect(lastPath()).toBe('/maps/m1/decisions/n1/table/evaluate');
    expect(lastBody()).toEqual({ inputs: { tier: 'gold' } });
  });

  it('lists the decisions a task links to', async () => {
    await decisionsApi.taskLinks('m1', 'n1');

    expect(lastPath()).toBe('/maps/m1/nodes/n1/decisions');
  });

  it('replaces a task’s decision links', async () => {
    await decisionsApi.setTaskLinks('m1', 'n1', ['d1', 'd2']);

    expect(lastInit().method).toBe('PUT');
    expect(lastBody()).toEqual({ decision_map_ids: ['d1', 'd2'] });
  });

  it('answers which tasks use a decision', async () => {
    await decisionsApi.usedBy('d1');

    expect(lastPath()).toBe('/maps/d1/used-by-tasks');
  });
});

describe('playbacksApi', () => {
  it('lists playbacks for the working copy', async () => {
    await playbacksApi.list('m1');

    expect(lastPath()).toBe('/maps/m1/playbacks');
  });

  it('lists the published playbacks', async () => {
    await playbacksApi.list('m1', true);

    expect(lastPath()).toBe('/maps/m1/playbacks?published=true');
  });

  it('creates a playback', async () => {
    await playbacksApi.create('m1', { name: 'Happy path', steps: ['n1', 'n2'] });

    expect(lastInit().method).toBe('POST');
    expect(lastBody()).toEqual({ name: 'Happy path', steps: ['n1', 'n2'] });
  });

  it('updates a playback', async () => {
    await playbacksApi.update('m1', 'p1', { name: 'Renamed', steps: [] });

    expect(lastPath()).toBe('/maps/m1/playbacks/p1');
    expect(lastInit().method).toBe('PUT');
  });

  it('removes a playback', async () => {
    await playbacksApi.remove('m1', 'p1');

    expect(lastInit().method).toBe('DELETE');
  });
});

describe('glossaryApi', () => {
  it('browses every term', async () => {
    await glossaryApi.browse();

    expect(lastPath()).toBe('/glossary');
  });

  it('suggests within a category, escaping both parameters', async () => {
    await glossaryApi.suggest('Business owner', 'a&b');

    const path = lastPath();
    expect(path).toContain('category=Business%20owner');
    expect(path).toContain('q=a%26b');
    expect(path).toContain('limit=8');
  });

  it('takes an explicit suggestion limit', async () => {
    await glossaryApi.suggest('role', '', 3);

    expect(lastPath()).toContain('limit=3');
  });

  it('adds a term', async () => {
    await glossaryApi.add({ category: 'role', value: 'Cashier' });

    expect(lastInit().method).toBe('POST');
    expect(lastBody()).toEqual({ category: 'role', value: 'Cashier' });
  });

  it('updates a term’s visibility', async () => {
    await glossaryApi.update('t1', { visibility_status: 'preferred' });

    expect(lastPath()).toBe('/glossary/t1');
    expect(lastInit().method).toBe('PUT');
  });

  it('removes a term', async () => {
    await glossaryApi.remove('t1');

    expect(lastInit().method).toBe('DELETE');
  });
});

describe('propertiesApi', () => {
  it('reads every definition, hidden ones included', async () => {
    await propertiesApi.all();

    expect(lastPath()).toBe('/property-definitions/all');
  });

  it('creates a definition', async () => {
    await propertiesApi.create({
      key: 'cost',
      label: 'Cost',
      value_type: 'number',
      applies_to: 'activity',
    } as Parameters<typeof propertiesApi.create>[0]);

    expect(lastPath()).toBe('/property-definitions');
    expect(lastInit().method).toBe('POST');
  });

  it('updates a definition', async () => {
    await propertiesApi.update('p1', { label: 'Unit cost' });

    expect(lastPath()).toBe('/property-definitions/p1');
    expect(lastInit().method).toBe('PUT');
  });

  it('removes a definition', async () => {
    await propertiesApi.remove('p1');

    expect(lastInit().method).toBe('DELETE');
  });
});

describe('usersApi', () => {
  it('reads the current user', async () => {
    await usersApi.me();

    expect(lastPath()).toBe('/users/me');
  });

  it('updates the profile', async () => {
    await usersApi.update({ display_name: 'Kev' });

    expect(lastInit().method).toBe('PUT');
    expect(lastBody()).toEqual({ display_name: 'Kev' });
  });
});

describe('organizationsApi', () => {
  it('reads and renames the current organization', async () => {
    await organizationsApi.current();
    expect(lastPath()).toBe('/organizations/current');

    await organizationsApi.rename('Redworks Ltd');
    expect(lastInit().method).toBe('PUT');
    expect(lastBody()).toEqual({ name: 'Redworks Ltd' });
  });

  it('lists members', async () => {
    await organizationsApi.members();

    expect(lastPath()).toBe('/organizations/current/members');
  });

  it('updates a member', async () => {
    await organizationsApi.updateMember('u1', { role: 'editor' });

    expect(lastPath()).toBe('/organizations/current/members/u1');
    expect(lastBody()).toEqual({ role: 'editor' });
  });

  it('removes a member', async () => {
    await organizationsApi.removeMember('u1');

    expect(lastInit().method).toBe('DELETE');
  });

  it('lists invitations', async () => {
    await organizationsApi.invitations();

    expect(lastPath()).toBe('/organizations/current/invitations');
  });

  it('invites a non-admin by default', async () => {
    await organizationsApi.invite('new@example.com', 'viewer');

    expect(lastBody()).toEqual({
      email: 'new@example.com',
      role: 'viewer',
      is_admin: false,
    });
  });

  it('invites an admin when asked', async () => {
    await organizationsApi.invite('new@example.com', 'editor', true);

    expect(lastBody()).toMatchObject({ is_admin: true });
  });

  it('revokes an invitation', async () => {
    await organizationsApi.revokeInvitation('i1');

    expect(lastPath()).toBe('/organizations/current/invitations/i1');
    expect(lastInit().method).toBe('DELETE');
  });

  it('previews an invitation without being signed in, escaping the token', async () => {
    await organizationsApi.previewInvitation('a/b+c');

    expect(lastPath()).toBe(
      '/organizations/invitations/preview?token=a%2Fb%2Bc'
    );
  });

  it('accepts an invitation', async () => {
    await organizationsApi.acceptInvitation('tok');

    expect(lastPath()).toBe('/organizations/invitations/accept');
    expect(lastBody()).toEqual({ token: 'tok' });
  });
});

describe('roleAllows', () => {
  it('ranks the roles least to most capable', () => {
    expect(ROLE_RANK.viewer).toBeLessThan(ROLE_RANK.contributor);
    expect(ROLE_RANK.contributor).toBeLessThan(ROLE_RANK.editor);
  });

  it('lets a role do its own job', () => {
    expect(roleAllows('editor', 'editor')).toBe(true);
    expect(roleAllows('viewer', 'viewer')).toBe(true);
  });

  it('lets a more capable role do a lesser one’s job', () => {
    expect(roleAllows('editor', 'viewer')).toBe(true);
    expect(roleAllows('contributor', 'viewer')).toBe(true);
  });

  it('refuses to promote a lesser role', () => {
    expect(roleAllows('viewer', 'editor')).toBe(false);
    expect(roleAllows('contributor', 'editor')).toBe(false);
  });

  it('ranks an unknown or missing role lowest, so it is refused', () => {
    // Anything unrecognised must fail closed rather than sail through.
    expect(roleAllows(undefined, 'viewer')).toBe(false);
    expect(roleAllows('superuser', 'viewer')).toBe(false);
  });

  it('describes every role for the admin page', () => {
    expect(Object.keys(ROLE_DESCRIPTIONS).sort()).toEqual(
      ['contributor', 'editor', 'viewer']
    );
  });
});

describe('documentsApi', () => {
  it('asks for every document, or as one version of a process sees them', async () => {
    fetchMock.mockResolvedValue(jsonResponse({}));
    await documentsApi.get();
    expect(lastPath()).toBe('/documents');

    await documentsApi.get({ mapId: 'm1', published: true });
    expect(lastPath()).toBe('/documents?map_id=m1&published=true');
  });

  it('sends only what changed', async () => {
    fetchMock.mockResolvedValue(jsonResponse({}));
    await documentsApi.update('d1', { needs_approval: true });
    expect(lastPath()).toBe('/documents/d1');
    expect(lastInit().method).toBe('PUT');
    expect(lastBody()).toEqual({ needs_approval: true });
  });
});
