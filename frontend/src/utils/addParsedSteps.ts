import type { CatalogueKind, DiscoveryActivity, DiscoveryMilestone } from '../services/api';
import type { ParsedPhase, ParsedStep } from './parseSteps';
import { flatten, newActivity, newMilestone, type Outline } from './outline';

type NameFor = (kind: CatalogueKind, spoken: string) => string;

/** Drop the rows nobody has typed in yet: the pasted list is what they were for. */
function withoutBlanks(milestones: DiscoveryMilestone[]): DiscoveryMilestone[] {
  const isBlank = (step: DiscoveryActivity) =>
    flatten([step]).every((entry) => !entry.label.trim());
  return milestones
    .map((milestone) => ({
      ...milestone,
      activities: milestone.activities.filter((step) => !isBlank(step)),
    }))
    .filter((milestone) => milestone.name.trim() || milestone.activities.length > 0);
}

/** Add a pasted list to the end of an outline, with names the catalogue uses. */
export function addParsedSteps(
  outline: Outline,
  parsed: ParsedPhase[],
  nameFor: NameFor
): Outline {
  const toActivity = (step: ParsedStep): DiscoveryActivity => ({
    ...newActivity(step.label),
    participant: step.role ? nameFor('roles', step.role) : '',
    systems: [...new Set(step.systems.map((name) => nameFor('systems', name)))],
  });

  const milestones = withoutBlanks(outline.milestones);
  for (const phase of parsed) {
    const activities = phase.steps.map(toActivity);
    const last = milestones[milestones.length - 1];
    if (phase.name === null && last) {
      milestones[milestones.length - 1] = {
        ...last,
        activities: [...last.activities, ...activities],
      };
    } else {
      milestones.push({ ...newMilestone(phase.name ?? ''), activities });
    }
  }
  return { ...outline, milestones };
}

