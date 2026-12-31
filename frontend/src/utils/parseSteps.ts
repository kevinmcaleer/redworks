/** A pasted list, read as phases and steps. */

export interface ParsedStep {
  label: string;
  role: string;
  systems: string[];
}

export interface ParsedPhase {
  /** Null for steps above the first phase heading. */
  name: string | null;
  steps: ParsedStep[];
}

/** Spreadsheet cells arrive tabbed; people type pipes or commas. */
function separatorOf(line: string): string {
  return ['\t', '|'].find((mark) => line.includes(mark)) ?? ',';
}

function parseStep(line: string): ParsedStep {
  const [label, role = '', systems = ''] = line
    .split(separatorOf(line))
    .map((cell) => cell.trim());
  return {
    label,
    role,
    systems: systems
      .split(/[+;]/)
      .map((name) => name.trim())
      .filter(Boolean),
  };
}

/** One step per line: step, who, system + system. "Name:" starts a phase. */
export function parseSteps(text: string): ParsedPhase[] {
  const phases: ParsedPhase[] = [];
  for (const line of text.split('\n').filter((entry) => entry.trim())) {
    if (/:\s*$/.test(line)) {
      phases.push({ name: line.trim().slice(0, -1).trim(), steps: [] });
      continue;
    }
    if (phases.length === 0) phases.push({ name: null, steps: [] });
    const step = parseStep(line);
    if (step.label) phases[phases.length - 1].steps.push(step);
  }
  return phases;
}
