/** One of Kev's Power Tools, as the shared list describes it. */
export interface PowerTool {
  id: string;
  name: string;
  url: string;
  description: string;
  /** "soon" for a tool that is not open yet: listed, but not a link. */
  status: 'live' | 'soon';
  /** On a site outside kevspowertools.com, so it opens in a new tab. */
  external: boolean;
}

export const CURRENT_TOOL_ID = 'redworks';
export const HOME_URL = 'https://kevspowertools.com/';
/** The one list every tool's switcher reads, kept in the kevspowertools.com repo. */
export const TOOLS_URL = `${HOME_URL}apps.json`;

const HOME_DOMAIN = 'kevspowertools.com';
const EXTERNAL_DOMAINS = ['noodleplanner.com', 'filmcolab.com'];
const TIMEOUT_MS = 5000;

const isOn = (host: string, domain: string) =>
  host === domain || host.endsWith(`.${domain}`);

/** The host of an https address on one of Kev's sites, so a bad list cannot send anyone elsewhere. */
function allowedHost(value: string): string | null {
  try {
    const { protocol, hostname } = new URL(value);
    const known = [HOME_DOMAIN, ...EXTERNAL_DOMAINS].some((d) => isOn(hostname, d));
    return protocol === 'https:' && known ? hostname : null;
  } catch {
    return null;
  }
}

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

function parseTool(entry: Record<string, unknown> | null): PowerTool | null {
  const id = text(entry?.id);
  const name = text(entry?.name);
  const url = text(entry?.url);
  const host = allowedHost(url);
  if (!id || !name || !host) return null;
  return {
    id,
    name,
    url,
    description: text(entry?.description),
    // Anything but "soon" counts as live, so a status added later never hides a tool.
    status: entry?.status === 'soon' ? 'soon' : 'live',
    external: !isOn(host, HOME_DOMAIN),
  };
}

/** The well-formed entries of a list; empty when there are none. */
export function parseTools(data: unknown): PowerTool[] {
  const entries = (data as { apps?: unknown } | null)?.apps;
  if (!Array.isArray(entries)) return [];
  const tools = new Map<string, PowerTool>();
  for (const entry of entries) {
    const tool = parseTool(entry);
    if (tool && !tools.has(tool.id)) tools.set(tool.id, tool);
  }
  return [...tools.values()];
}

/** Shown until the shared list arrives, or when it cannot be read. */
export const BUNDLED_TOOLS = parseTools({
  apps: [
    { id: 'puddle', name: 'Puddle', url: 'https://puddle.kevspowertools.com/', description: 'Messy data to tidy, in your browser' },
    { id: 'mermaid-factory', name: 'Mermaid Factory', url: 'https://mermaid.kevspowertools.com/', description: 'Mermaid diagrams with a live preview' },
    { id: 'wellyboot-bi', name: 'Wellyboot BI', url: 'https://wellyboot.kevspowertools.com/', description: 'Charts and dashboards from Puddle data', status: 'soon' },
    { id: 'redworks', name: 'Redworks', url: 'https://redworks.kevspowertools.com/', description: 'Map how work gets done' },
    { id: 'tables', name: 'Tables', url: 'https://tables.kevspowertools.com/', description: 'A simple database, viewed your way', status: 'soon' },
    { id: 'noodleplanner', name: 'NoodlePlanner', url: 'https://www.noodleplanner.com/', description: 'Plan it out, step by step' },
    { id: 'filmcolab', name: 'FilmColab', url: 'https://www.filmcolab.com/', description: 'Make films together' },
  ],
});

/** The shared list, or the bundled copy when it cannot be read. Never rejects. */
export async function loadTools(): Promise<PowerTool[]> {
  try {
    const response = await fetch(TOOLS_URL, {
      credentials: 'omit',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const tools = response.ok ? parseTools(await response.json()) : [];
    return tools.length > 0 ? tools : BUNDLED_TOOLS;
  } catch {
    return BUNDLED_TOOLS;
  }
}
