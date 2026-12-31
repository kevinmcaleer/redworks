import { useState } from 'react';
import { Dropdown } from 'react-bootstrap';
import {
  BUNDLED_TOOLS,
  CURRENT_TOOL_ID,
  HOME_URL,
  loadTools,
  type PowerTool,
} from '../services/powerTools';

function ToolItem({ tool }: { tool: PowerTool }) {
  const current = tool.id === CURRENT_TOOL_ID;
  const soon = tool.status === 'soon' && !current;
  const label = (
    <>
      <span className="d-block fw-medium">{tool.name}</span>
      <span className="d-block small text-muted">
        {soon ? 'Coming soon' : tool.description}
      </span>
    </>
  );

  if (current) {
    return (
      <Dropdown.ItemText className="app-switcher-current" aria-current="true">
        {label}
      </Dropdown.ItemText>
    );
  }
  if (soon) return <Dropdown.ItemText>{label}</Dropdown.ItemText>;
  return (
    <Dropdown.Item
      href={tool.url}
      {...(tool.external && { target: '_blank', rel: 'noopener noreferrer' })}
    >
      {label}
    </Dropdown.Item>
  );
}

/**
 * The way to Kev's other Power Tools, before the wordmark. It shows the bundled
 * list at once and reads the shared one when opened, so nothing is fetched
 * from another site until you ask.
 */
function AppSwitcher() {
  const [tools, setTools] = useState(BUNDLED_TOOLS);

  const refresh = (open: boolean) => {
    if (open) void loadTools().then(setTools);
  };

  return (
    <Dropdown className="app-switcher" onToggle={refresh}>
      <Dropdown.Toggle
        id="app-switcher"
        bsPrefix="app-switcher-toggle"
        variant="link"
        aria-label="Switch app"
        title="Switch app"
      >
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" focusable="false">
          {[3, 9, 15].flatMap((y) =>
            [3, 9, 15].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.75" />)
          )}
        </svg>
      </Dropdown.Toggle>
      <Dropdown.Menu>
        <Dropdown.Header>Kev&apos;s Power Tools</Dropdown.Header>
        {tools.map((tool) => (
          <ToolItem key={tool.id} tool={tool} />
        ))}
        <Dropdown.Divider />
        <Dropdown.Item href={HOME_URL}>All tools</Dropdown.Item>
      </Dropdown.Menu>
    </Dropdown>
  );
}

export default AppSwitcher;
