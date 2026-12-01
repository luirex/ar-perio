/* Importar PDF → bloques de lección (Párrafo, Lista, Nota, Claves).
 * Carga pdf.js bajo demanda (cdnjs), extrae el texto con su tamaño de letra y lo
 * ordena según la estructura más parecida. Todo queda editable después. */
const PDFJS_VER = "3.11.174";
const PDFJS_BASE = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VER}/`;

async function loadPdfJs() {
  if (window.pdfjsLib) return window.pdfjsLib;
  await new Promise((ok, ko) => {
    const s = document.createElement("script");
    s.src = PDFJS_BASE + "pdf.min.js";
    s.onload = ok; s.onerror = () => ko(new Error("No se pudo cargar pdf.js (¿sin conexión?)"));
    document.head.appendChild(s);
  });
  // El worker se carga como blob para evitar el bloqueo de origen cruzado
  const code = await (await fetch(PDFJS_BASE + "pdf.worker.min.js")).text();
  window.pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
  return window.pdfjsLib;
}

/** Devuelve líneas [{text,size,y,page,bold}] en orden de lectura. */
async function extractLines(buf) {
  const pdfjs = await loadPdfJs();
  const doc = await pdfjs.getDocument({ data: buf }).promise;
  const lines = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await (await doc.getPage(p)).getTextContent();
    const rows = [];
    for (const it of page.items) {
      if (!it.str || !it.str.trim() && !it.str) continue;
      const y = it.transform[5], size = Math.abs(it.transform[3]) || it.height || 10;
      let r = rows.find((r) => Math.abs(r.y - y) < size * 0.4);
      if (!r) rows.push((r = { y, size: 0, parts: [], page: p, bold: false }));
      r.parts.push({ x: it.transform[4], s: it.str });
      r.size = Math.max(r.size, size);
      if (/bold|black|heavy/i.test(page.styles?.[it.fontName]?.fontFamily ?? "") || /bold/i.test(it.fontName ?? "")) r.bold = true;
    }
    rows.sort((a, b) => b.y - a.y);
    for (const r of rows) {
      r.parts.sort((a, b) => a.x - b.x);
      const text = r.parts.map((q) => q.s).join("").replace(/\s+/g, " ").trim();
      if (text) lines.push({ text, size: r.size, y: r.y, page: p, bold: r.bold });
    }
  }
  return lines;
}

const BULLET = /^([•·▪●◦■□○\-–—*]|\(?\d{1,2}[.)]|[a-zA-Z][.)])\s+/;
const NOTE_RX = /^(nota cl[ií]nica|cl[ií]nic[oa]|nota|importante|precauci[oó]n|advertencia|atenci[oó]n|cuidado|tip|consejo|recuerda|recuerde)\s*[:：.-]\s*(.*)$/i;
const KEYS_RX = /^(claves?|puntos? clave|resumen|definiciones?|conceptos? clave|glosario)\s*:?\s*$/i;
const KV_RX = /^([A-ZÁÉÍÓÚÑa-záéíóúñ][^:：]{1,40}?)\s*[:：]\s+(\S.*)$/;

/** Clasifica las líneas en bloques de lección. Pura (testeable sin PDF). */
function linesToBlocks(lines) {
  if (!lines.length) return { title: "", blocks: [] };
  const freq = {};
  for (const l of lines) { const k = Math.round(l.size); freq[k] = (freq[k] ?? 0) + l.text.length; }
  const body = +Object.entries(freq).sort((a, b) => b[1] - a[1])[0][0];
  const maxSize = Math.max(...lines.map((l) => l.size));
  let title = "";
  if (maxSize > body * 1.3) {
    const t = lines.find((l) => l.size === maxSize);
    if (t && t.text.length < 120) { title = t.text; lines = lines.filter((l) => l !== t); }
  }
  const isHead = (l) => l.size > body * 1.12 ||
    (l.text.length < 70 && !/[.;,]$/.test(l.text) && (l.bold || (/^[A-ZÁÉÍÓÚÑ0-9 ·:\-]+$/.test(l.text) && l.text.length > 3)) && !BULLET.test(l.text) && !KV_RX.test(l.text));
  const blocks = [];
  let para = null, list = null, kv = null, prev = null, head = null;
  const takeHead = () => { const h = head; head = null; return h; };
  const flush = () => {
    if (para) {
      const h = takeHead(), txt = para.join(" ").replace(/-\s+(?=[a-záéíóúñ])/g, "").trim();
      blocks.push({ type: "p", text: h ? `**${h}.** ${txt}` : txt });
    } else if (list) {
      const h = takeHead(); if (h) blocks.push({ type: "p", text: `**${h}**` });
      blocks.push({ type: "list", items: list.items, ordered: list.ordered });
    } else if (kv) {
      blocks.push({ type: "kv", title: kv.title || takeHead() || "Claves", items: kv.items });
      head = null;
    }
    para = list = kv = null;
  };
  const flushHead = () => { if (head) { blocks.push({ type: "p", text: `**${head}**` }); head = null; } };
  const isKV = (l) => {
    if (!l || BULLET.test(l.text) || NOTE_RX.test(l.text)) return false;
    const m = l.text.match(KV_RX);
    return !!m && m[2].length > 3 && m[1].trim().split(/\s+/).length <= 5 && !/[.;]$/.test(m[1]);
  };
  let pendingKeys = null;
  for (let n = 0; n < lines.length; n++) {
    const l = lines[n], t = l.text, nx = lines[n + 1];
    const gap = prev && prev.page === l.page ? prev.y - l.y : 0;
    const newPara = gap > l.size * 1.7;
    prev = l;
    if (KEYS_RX.test(t)) { flush(); flushHead(); pendingKeys = t.replace(/:$/, ""); continue; }
    if (isHead(l) && !isKV(l)) {
      flush(); flushHead();
      head = t.replace(/\s*:$/, "");
      continue;
    }
    const nm = t.match(NOTE_RX);
    if (nm) {
      flush(); flushHead();
      const w = nm[1].toLowerCase();
      const tone = /precauci|advertencia|atenci|cuidado/.test(w) ? "warn" : /cl[ií]nic/.test(w) ? "clinical" : "tip";
      blocks.push({ type: "note", tone, text: nm[2] });
      continue;
    }
    const bm = t.match(BULLET);
    if (bm) {
      const ordered = /\d|[a-z]/i.test(bm[1]);
      if (para || kv) flush();
      if (!list || list.ordered !== ordered) { flush(); list = { items: [], ordered }; }
      list.items.push(t.replace(BULLET, ""));
      continue;
    }
    // Término: definición → bloque «Claves» (término = título de la fila, definición = su texto)
    if (isKV(l) && (kv || pendingKeys || isKV(nx))) {
      if (para || list) flush();
      if (!kv) { kv = { title: pendingKeys ?? "", items: [] }; pendingKeys = null; }
      const km = t.match(KV_RX);
      kv.items.push({ k: km[1].trim(), v: km[2].trim() });
      continue;
    }
    if (list && !newPara && list.items.length) { list.items[list.items.length - 1] += " " + t; continue; }
    if (kv && !newPara) { kv.items[kv.items.length - 1].v += " " + t; continue; }
    const last = blocks[blocks.length - 1];
    if (!para && !list && !kv && !head && last?.type === "note" && !newPara) { last.text += " " + t; continue; }
    if (para && newPara) flush();
    if (list || kv) flush();
    (para ??= []).push(t);
  }
  flush(); flushHead();
  return { title, blocks: blocks.filter((b) => (b.text ?? b.items?.length ?? 1)) };
}

async function importPdfToBlocks(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  const lines = await extractLines(buf);
  if (!lines.length) throw new Error("El PDF no contiene texto seleccionable (¿es un escaneo?).");
  return linesToBlocks(lines);
}

function pickPdf() {
  return new Promise((res) => {
    const i = document.createElement("input");
    i.type = "file"; i.accept = "application/pdf,.pdf";
    i.onchange = () => res(i.files?.[0] ?? null);
    i.click();
  });
}

window.PdfLesson = { importPdfToBlocks, linesToBlocks, pickPdf };
