import { useState, type ReactNode } from 'react';
import { Button, Dropdown, Form, Modal } from 'react-bootstrap';
import { exportsApi } from '../../services/api';

/**
 * The export menu: the documentation pack in the formats stakeholders
 * actually consume. Word and PDF walk the same sections as the Documentation
 * view; Excel pivots the same answers one worksheet per property; the print
 * PDF tiles the diagram across pages at the chosen width. Mermaid remains
 * the lightweight text interchange, over in the diagram's source pane.
 *
 * Given children, it is a wider menu that ends with the exports: that is how
 * a process's Share button is made.
 */
function ExportMenu({
  mapId,
  title = 'Export',
  variant = 'outline-secondary',
  children,
}: {
  mapId: string;
  title?: string;
  variant?: string;
  children?: ReactNode;
}) {
  const [printing, setPrinting] = useState(false);
  const [pageSize, setPageSize] = useState('A4');
  const [pagesWide, setPagesWide] = useState(1);
  const [numbering, setNumbering] = useState(true);
  const [includeLinked, setIncludeLinked] = useState(false);
  const [withDiagram, setWithDiagram] = useState(true);

  const download = (url: string) => {
    window.open(url, '_blank');
  };

  return (
    <>
      <Dropdown align="end">
        <Dropdown.Toggle variant={variant} size="sm">
          {title}
        </Dropdown.Toggle>
        <Dropdown.Menu>
          {children && (
            <>
              {children}
              <Dropdown.Divider />
              <Dropdown.Header>Export</Dropdown.Header>
            </>
          )}
          <Dropdown.Item
            onClick={() => download(exportsApi.wordUrl(mapId, withDiagram, includeLinked))}
          >
            Word (.docx)
          </Dropdown.Item>
          <Dropdown.Item
            onClick={() => download(exportsApi.pdfUrl(mapId, withDiagram, includeLinked))}
          >
            PDF
          </Dropdown.Item>
          <Dropdown.Item onClick={() => download(exportsApi.excelUrl(mapId))}>
            Excel (.xlsx)
          </Dropdown.Item>
          <Dropdown.Item onClick={() => download(exportsApi.bpmnUrl(mapId))}>
            BPMN 2.0 (.bpmn)
          </Dropdown.Item>
          <Dropdown.Item onClick={() => setPrinting(true)}>
            Print diagram (PDF)…
          </Dropdown.Item>
          <Dropdown.Divider />
          <Dropdown.ItemText className="small text-muted" style={{ maxWidth: 240 }}>
            <Form.Check
              type="checkbox"
              id="export-with-diagram"
              label="Include diagram image"
              checked={withDiagram}
              onChange={(event) => setWithDiagram(event.target.checked)}
            />
            <Form.Check
              type="checkbox"
              id="export-with-linked"
              label="Include linked processes"
              checked={includeLinked}
              onChange={(event) => setIncludeLinked(event.target.checked)}
            />
          </Dropdown.ItemText>
        </Dropdown.Menu>
      </Dropdown>

      <Modal show={printing} onHide={() => setPrinting(false)}>
        <Modal.Header closeButton>
          <Modal.Title>Print diagram</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          <Form.Group className="mb-3" controlId="print-page-size">
            <Form.Label>Page size</Form.Label>
            <Form.Select
              value={pageSize}
              onChange={(event) => setPageSize(event.target.value)}
            >
              <option value="A4">A4</option>
              <option value="A3">A3</option>
              <option value="Letter">Letter</option>
            </Form.Select>
          </Form.Group>
          <Form.Group className="mb-3" controlId="print-pages-wide">
            <Form.Label>
              Scale across pages: {pagesWide} {pagesWide === 1 ? 'page' : 'pages'} wide
            </Form.Label>
            <Form.Range
              min={1}
              max={4}
              value={pagesWide}
              onChange={(event) => setPagesWide(Number(event.target.value))}
            />
          </Form.Group>
          <Form.Check
            type="checkbox"
            id="print-numbering"
            className="mb-2"
            label="Show activity numbers"
            checked={numbering}
            onChange={(event) => setNumbering(event.target.checked)}
          />
          <Form.Check
            type="checkbox"
            id="print-linked"
            label="Include linked processes"
            checked={includeLinked}
            onChange={(event) => setIncludeLinked(event.target.checked)}
          />
        </Modal.Body>
        <Modal.Footer>
          <Button variant="secondary" onClick={() => setPrinting(false)}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              setPrinting(false);
              download(
                exportsApi.printUrl(mapId, {
                  pageSize,
                  pagesWide,
                  numbering,
                  includeLinked,
                })
              );
            }}
          >
            Download PDF
          </Button>
        </Modal.Footer>
      </Modal>
    </>
  );
}

export default ExportMenu;
