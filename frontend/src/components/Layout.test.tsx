/** @vitest-environment jsdom */
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import Layout from './Layout';

afterEach(cleanup);

function renderLayout() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<Layout />}>
          <Route index element={<p>Page content</p>} />
        </Route>
      </Routes>
    </MemoryRouter>
  );
}

describe('Layout', () => {
  it('shows the brand', () => {
    renderLayout();

    expect(screen.getByText('Redworks')).toBeTruthy();
  });

  it('renders the routed page through the outlet', () => {
    renderLayout();

    expect(screen.getByText('Page content')).toBeTruthy();
  });

  it('offers the primary navigation', () => {
    renderLayout();

    expect(screen.getByText('Home')).toBeTruthy();
    expect(screen.getByText('Maps')).toBeTruthy();
    expect(screen.getByText('Account')).toBeTruthy();
  });
});
