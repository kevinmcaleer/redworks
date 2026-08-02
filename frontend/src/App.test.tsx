/** @vitest-environment jsdom */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';

// The pages have their own tests; here only the routing table matters.
vi.mock('./pages/Home', () => ({ default: () => <div>Home page</div> }));
vi.mock('./pages/MapEditor', () => ({ default: () => <div>Map editor</div> }));
vi.mock('./pages/Login', () => ({ default: () => <div>Login page</div> }));
vi.mock('bootstrap/dist/css/bootstrap.min.css', () => ({}));

const { default: App } = await import('./App');

afterEach(cleanup);

function renderAt(path: string) {
  window.history.pushState({}, '', path);
  return render(<App />);
}

describe('App routing', () => {
  it('renders the map list at the root', () => {
    renderAt('/');

    expect(screen.getByText('Home page')).toBeTruthy();
  });

  it('renders the editor for a map id', () => {
    renderAt('/maps/abc-123');

    expect(screen.getByText('Map editor')).toBeTruthy();
  });

  it('renders login outside the main layout', () => {
    renderAt('/login');

    expect(screen.getByText('Login page')).toBeTruthy();
  });
});
