/* redworks — process mapping front-end (vanilla JS + bpmn-js) */

const api = {
  async list() {
    const r = await fetch("/api/processes");
    return r.json();
  },
  async get(id) {
    const r = await fetch(`/api/processes/${id}`);
    if (!r.ok) throw new Error("Load failed");
    return r.json();
  },
  async create(data) {
    const r = await fetch("/api/processes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (!r.ok) throw new Error("Create failed");
    return r.json();
  },
  async update(id, data) {
    const r = await fetch(`/api/processes/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (!r.ok) throw new Error("Save failed");
    return r.json();
  },
  async remove(id) {
    const r = await fetch(`/api/processes/${id}`, { method: "DELETE" });
    if (!r.ok) throw new Error("Delete failed");
  },
};

// ---- DOM refs ----
const el = {
  list: document.getElementById("process-list"),
  canvas: document.getElementById("canvas"),
  empty: document.getElementById("empty-state"),
  meta: document.getElementById("meta-bar"),
  name: document.getElementById("proc-name"),
  level: document.getElementById("proc-level"),
  desc: document.getElementById("proc-desc"),
  save: document.getElementById("btn-save"),
  pdf: document.getElementById("btn-pdf"),
  status: document.getElementById("save-status"),
};

// ---- State ----
let modeler = null;
let currentId = null;
let currentName = "";
let dirty = false;

function setDirty(value) {
  dirty = value;
  el.save.disabled = !value || currentId === null;
  el.status.textContent = value ? "Unsaved changes" : currentId ? "Saved" : "";
}

// ---- bpmn-js modeler ----
function initModeler() {
  modeler = new BpmnJS({ container: el.canvas });
  modeler.on("commandStack.changed", () => {
    if (currentId !== null) setDirty(true);
  });
}

// ---- Process list ----
async function refreshList() {
  const items = await api.list();
  el.list.innerHTML = "";
  for (const p of items) {
    const li = document.createElement("li");
    li.className = "process-item" + (p.id === currentId ? " active" : "");
    li.innerHTML = `
      <span class="pi-name"></span>
      <span class="pi-meta">Level ${p.level}</span>
      <button class="pi-del" title="Delete">✕</button>`;
    li.querySelector(".pi-name").textContent = p.name;
    li.addEventListener("click", (e) => {
      if (e.target.classList.contains("pi-del")) return;
      selectProcess(p.id);
    });
    li.querySelector(".pi-del").addEventListener("click", async (e) => {
      e.stopPropagation();
      if (!confirm(`Delete "${p.name}"? This cannot be undone.`)) return;
      await api.remove(p.id);
      if (p.id === currentId) clearSelection();
      refreshList();
    });
    el.list.appendChild(li);
  }
}

function clearSelection() {
  currentId = null;
  currentName = "";
  el.meta.classList.add("hidden");
  el.empty.classList.remove("hidden");
  el.pdf.disabled = true;
  setDirty(false);
}

// ---- Load / select ----
async function selectProcess(id) {
  if (dirty && !confirm("Discard unsaved changes?")) return;
  const p = await api.get(id);
  currentId = p.id;
  currentName = p.name;
  el.name.value = p.name;
  el.level.value = String(p.level);
  el.desc.value = p.description || "";
  el.meta.classList.remove("hidden");
  el.empty.classList.add("hidden");
  el.pdf.disabled = false;

  try {
    await modeler.importXML(p.bpmn_xml);
    modeler.get("canvas").zoom("fit-viewport");
  } catch (err) {
    console.error("BPMN import error", err);
    alert("Could not load this diagram — the BPMN XML may be invalid.");
  }
  setDirty(false);
  refreshList();
}

// ---- Save ----
async function save() {
  if (currentId === null) return;
  el.status.textContent = "Saving…";
  const { xml } = await modeler.saveXML({ format: true });
  await api.update(currentId, {
    name: el.name.value.trim() || "Untitled process",
    description: el.desc.value,
    level: parseInt(el.level.value, 10),
    bpmn_xml: xml,
  });
  currentName = el.name.value.trim() || "Untitled process";
  setDirty(false);
  refreshList();
}

// ---- New ----
async function newProcess() {
  const name = prompt("Name for the new process:", "New Process");
  if (name === null) return;
  const p = await api.create({ name: name.trim() || "New Process", level: 1 });
  await refreshList();
  selectProcess(p.id);
}

// ---- PDF export (browser print of the diagram SVG) ----
async function exportPdf() {
  if (currentId === null) return;
  const { svg } = await modeler.saveSVG();
  const title = currentName || "process";
  const win = window.open("", "_blank");
  win.document.write(`<!DOCTYPE html><html><head><title>${escapeHtml(title)}</title>
    <style>
      @page { size: landscape; margin: 12mm; }
      body { margin: 0; font-family: sans-serif; }
      h1 { font-size: 18px; margin: 0 0 12px; }
      svg { max-width: 100%; height: auto; }
    </style></head>
    <body><h1>${escapeHtml(title)}</h1>${svg}</body></html>`);
  win.document.close();
  win.focus();
  // Give the browser a tick to render the SVG before invoking print.
  win.addEventListener("load", () => setTimeout(() => win.print(), 150));
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

// ---- Wire up ----
el.save.addEventListener("click", save);
el.pdf.addEventListener("click", exportPdf);
el.name.addEventListener("input", () => setDirty(true));
el.desc.addEventListener("input", () => setDirty(true));
el.level.addEventListener("change", () => setDirty(true));
document.getElementById("btn-new").addEventListener("click", newProcess);
document.getElementById("btn-new-empty").addEventListener("click", newProcess);

window.addEventListener("beforeunload", (e) => {
  if (dirty) {
    e.preventDefault();
    e.returnValue = "";
  }
});

// ---- Boot ----
initModeler();
refreshList();
