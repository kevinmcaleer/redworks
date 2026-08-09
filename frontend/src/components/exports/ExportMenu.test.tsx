/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';

vi.mock('../../services/api', () => ({
  exportsApi: {
    wordUrl: (mapId: string, diagram: boolean, linked: boolean) =>
      `/api/maps/${mapId}/export/word?include_diagram=${diagram}&include_linked=${linked}`,
    pdfUrl: (mapId: string) => `/api/maps/${mapId}/export/pdf`,
    excelUrl: (mapId: string) => `/api/maps/${mapId}/export/excel`,
    printUrl: (mapId: string, options: Record<string, unknown>) =>
      `/api/maps/${mapId}/export/print?pages_wide=${options.pagesWide}&page_size=${options.pageSize}`,
  },
}));

const { default: ExportMenu } = await import('./ExportMenu');

const opened = vi.fn();

beforeEach(() => {
  opened.mockReset();
  window.open = opened as unknown as typeof window.open;
});

afterEach(cleanup);

describe('ExportMenu', () => {
  it('offers the whole matrix', () => {
    render(<ExportMenu mapId="m1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));

    for (const item of ['Word (.docx)', 'PDF', 'Excel (.xlsx)', 'Print diagram (PDF)…']) {
      expect(screen.getByText(item)).toBeTruthy();
    }
  });

  it('downloads Word with the chosen options', () => {
    render(<ExportMenu mapId="m1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    fireEvent.click(screen.getByLabelText('Include linked processes'));
    fireEvent.click(screen.getByText('Word (.docx)'));

    expect(opened).toHaveBeenCalledWith(
      '/api/maps/m1/export/word?include_diagram=true&include_linked=true',
      '_blank'
    );
  });

  it('the print dialog carries page size and the scale slider', () => {
    render(<ExportMenu mapId="m1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    fireEvent.click(screen.getByText('Print diagram (PDF)…'));

    fireEvent.change(screen.getByLabelText('Page size'), { target: { value: 'A3' } });
    fireEvent.change(screen.getByRole('slider'), { target: { value: '3' } });
    expect(screen.getByText(/3 pages wide/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Download PDF' }));

    expect(opened).toHaveBeenCalledWith(
      '/api/maps/m1/export/print?pages_wide=3&page_size=A3',
      '_blank'
    );
  });
});
