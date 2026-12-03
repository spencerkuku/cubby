// A small PowerPoint (.pptx) renderer: positions shapes from the slide, its layout and master,
// and draws text, pictures, fills and table text. It favours "readable and safe" over fidelity.
// Everything is built with DOM APIs and textContent; nothing from the file is parsed as HTML.

import JSZip from "jszip";

const NS = {
  a: "http://schemas.openxmlformats.org/drawingml/2006/main",
  p: "http://schemas.openxmlformats.org/presentationml/2006/main",
  r: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  rel: "http://schemas.openxmlformats.org/package/2006/relationships",
};

const EMU_PER_PT = 12700;
const MAX_SLIDES = 300;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Part {
  path: string;
  doc: Document;
  rels: Map<string, string>; // rId -> absolute part path
}

const parser = new DOMParser();

function resolvePath(base: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = base.split("/").slice(0, -1);
  for (const seg of target.split("/")) {
    if (seg === "..") parts.pop();
    else if (seg && seg !== ".") parts.push(seg);
  }
  return parts.join("/");
}

async function loadPart(zip: JSZip, path: string): Promise<Part | null> {
  const file = zip.file(path);
  if (!file) return null;
  const doc = parser.parseFromString(await file.async("string"), "application/xml");
  const rels = new Map<string, string>();
  const relsPath = path.replace(/([^/]+)$/, "_rels/$1.rels");
  const relsFile = zip.file(relsPath);
  if (relsFile) {
    const relDoc = parser.parseFromString(await relsFile.async("string"), "application/xml");
    for (const r of relDoc.getElementsByTagNameNS(NS.rel, "Relationship")) {
      if (r.getAttribute("TargetMode") === "External") continue;
      rels.set(r.getAttribute("Id") ?? "", resolvePath(path, r.getAttribute("Target") ?? ""));
    }
  }
  return { path, doc, rels };
}

const kids = (el: Element, ns: string, name: string) => [...el.children].filter((c) => c.namespaceURI === ns && c.localName === name);
const kid = (el: Element | null | undefined, ns: string, name: string) => (el ? kids(el, ns, name)[0] ?? null : null);
const num = (v: string | null | undefined, d = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};

function readXfrm(spPr: Element | null): Box | null {
  const xfrm = kid(spPr, NS.a, "xfrm");
  const off = kid(xfrm, NS.a, "off");
  const ext = kid(xfrm, NS.a, "ext");
  if (!off || !ext) return null;
  return { x: num(off.getAttribute("x")), y: num(off.getAttribute("y")), w: num(ext.getAttribute("cx")), h: num(ext.getAttribute("cy")) };
}

/** Placeholder identity, used to inherit position from the layout / master. */
function placeholderOf(shape: Element): { type: string; idx: string } | null {
  const nv = [...shape.children].find((c) => c.localName.startsWith("nv"));
  const ph = nv?.getElementsByTagNameNS(NS.p, "ph")[0];
  if (!ph) return null;
  return { type: ph.getAttribute("type") ?? "body", idx: ph.getAttribute("idx") ?? "" };
}

function findPlaceholderBox(part: Part | null, ph: { type: string; idx: string }): Box | null {
  if (!part) return null;
  const tree = part.doc.getElementsByTagNameNS(NS.p, "spTree")[0];
  if (!tree) return null;
  let byType: Box | null = null;
  for (const sp of tree.getElementsByTagNameNS(NS.p, "sp")) {
    const other = placeholderOf(sp);
    if (!other) continue;
    const box = readXfrm(kid(sp, NS.p, "spPr"));
    if (!box) continue;
    if (ph.idx && other.idx === ph.idx) return box;
    const norm = (t: string) => (t === "ctrTitle" ? "title" : t === "subTitle" ? "body" : t);
    if (!byType && norm(other.type) === norm(ph.type)) byType = box;
  }
  return byType;
}

function color(el: Element | null): string | null {
  const fill = kid(el, NS.a, "solidFill");
  const srgb = kid(fill, NS.a, "srgbClr")?.getAttribute("val");
  return srgb && /^[0-9a-f]{6}$/i.test(srgb) ? `#${srgb}` : null;
}

interface Ctx {
  zip: JSZip;
  slide: Part;
  layout: Part | null;
  master: Part | null;
  width: number; // slide width in EMU
  height: number;
  urls: string[];
}

/** Font size in container-query units, so text scales with the slide. */
const fontSize = (pt: number, ctx: Ctx) => `${((pt * EMU_PER_PT) / ctx.width) * 100}cqw`;

function place(el: HTMLElement, box: Box, ctx: Ctx) {
  el.style.left = `${(box.x / ctx.width) * 100}%`;
  el.style.top = `${(box.y / ctx.height) * 100}%`;
  el.style.width = `${(box.w / ctx.width) * 100}%`;
  el.style.height = `${(box.h / ctx.height) * 100}%`;
}

interface TextDefaults {
  pt: number;
  center: boolean;
  bullets: boolean;
}

function renderParagraphs(txBody: Element, ctx: Ctx, defaults: TextDefaults): HTMLElement {
  const defaultPt = defaults.pt;
  const wrap = document.createElement("div");
  wrap.className = "tx";
  const anchor = kid(txBody, NS.a, "bodyPr")?.getAttribute("anchor");
  if (anchor === "ctr") wrap.style.justifyContent = "center";
  else if (anchor === "b") wrap.style.justifyContent = "flex-end";

  for (const p of kids(txBody, NS.a, "p")) {
    const para = document.createElement("p");
    const pPr = kid(p, NS.a, "pPr");
    const algn = pPr?.getAttribute("algn");
    if (algn === "ctr" || (!algn && defaults.center)) para.style.textAlign = "center";
    else if (algn === "r") para.style.textAlign = "right";
    else if (algn === "just") para.style.textAlign = "justify";
    const lvl = num(pPr?.getAttribute("lvl"));
    if (lvl) para.style.paddingLeft = `${lvl * 1.5}em`;
    if (kid(pPr, NS.a, "buChar") || (defaults.bullets && !kid(pPr, NS.a, "buNone"))) para.classList.add("bullet");

    let any = false;
    for (const node of p.children) {
      if (node.namespaceURI !== NS.a) continue;
      if (node.localName === "br") {
        para.append(document.createElement("br"));
        continue;
      }
      if (node.localName !== "r" && node.localName !== "fld") continue;
      const text = kid(node, NS.a, "t")?.textContent ?? "";
      if (!text) continue;
      any = true;
      const span = document.createElement("span");
      span.textContent = text;
      const rPr = kid(node, NS.a, "rPr");
      const sz = num(rPr?.getAttribute("sz"), 0);
      span.style.fontSize = fontSize(sz ? sz / 100 : defaultPt, ctx);
      if (rPr?.getAttribute("b") === "1") span.style.fontWeight = "700";
      if (rPr?.getAttribute("i") === "1") span.style.fontStyle = "italic";
      if (rPr?.getAttribute("u") && rPr.getAttribute("u") !== "none") span.style.textDecoration = "underline";
      const c = color(rPr);
      if (c) span.style.color = c;
      para.append(span);
    }
    if (!any) para.style.fontSize = fontSize(defaultPt, ctx);
    para.append(any ? "" : " ");
    wrap.append(para);
  }
  return wrap;
}

async function picture(pic: Element, ctx: Ctx, box: Box): Promise<HTMLElement | null> {
  const blip = pic.getElementsByTagNameNS(NS.a, "blip")[0];
  const rid = blip?.getAttributeNS(NS.r, "embed");
  const path = rid ? ctx.slide.rels.get(rid) : undefined;
  const file = path ? ctx.zip.file(path) : null;
  if (!file) return null;
  const ext = path!.split(".").pop()!.toLowerCase();
  const type = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", bmp: "image/bmp", webp: "image/webp" }[ext];
  if (!type) return null; // EMF / WMF / SVG are skipped (SVG could carry script)
  const url = URL.createObjectURL(new Blob([await file.async("arraybuffer")], { type }));
  ctx.urls.push(url);
  const img = document.createElement("img");
  img.src = url;
  img.alt = "";
  img.className = "pic";
  place(img, box, ctx);
  return img;
}

function tableText(frame: Element, ctx: Ctx, box: Box): HTMLElement | null {
  const tbl = frame.getElementsByTagNameNS(NS.a, "tbl")[0];
  if (!tbl) return null;
  const table = document.createElement("table");
  table.className = "ptable";
  for (const tr of tbl.getElementsByTagNameNS(NS.a, "tr")) {
    const row = document.createElement("tr");
    for (const tc of kids(tr, NS.a, "tc")) {
      const cell = document.createElement("td");
      cell.textContent = [...tc.getElementsByTagNameNS(NS.a, "t")].map((t) => t.textContent).join(" ");
      cell.style.fontSize = fontSize(12, ctx);
      row.append(cell);
    }
    table.append(row);
  }
  const wrap = document.createElement("div");
  wrap.className = "shape";
  place(wrap, box, ctx);
  wrap.append(table);
  return wrap;
}

async function renderTree(tree: Element, ctx: Ctx, out: HTMLElement, depth = 0): Promise<void> {
  if (depth > 8) return;
  for (const node of tree.children) {
    if (node.namespaceURI !== NS.p) continue;
    if (node.localName === "grpSp") {
      await renderTree(node, ctx, out, depth + 1); // child offsets are close enough for previews
      continue;
    }
    const spPr = kid(node, NS.p, "spPr") ?? kid(node, NS.p, "xfrm")?.parentElement ?? null;
    let box = node.localName === "graphicFrame" ? readXfrmFrame(node) : readXfrm(spPr);
    const ph = placeholderOf(node);
    if (!box && ph) box = findPlaceholderBox(ctx.layout, ph) ?? findPlaceholderBox(ctx.master, ph);
    if (!box) continue;

    if (node.localName === "pic") {
      const img = await picture(node, ctx, box);
      if (img) out.append(img);
    } else if (node.localName === "graphicFrame") {
      const t = tableText(node, ctx, box);
      if (t) out.append(t);
    } else if (node.localName === "sp") {
      const shape = document.createElement("div");
      shape.className = "shape";
      place(shape, box, ctx);
      const fill = color(spPr);
      if (fill) shape.style.background = fill;
      const txBody = kid(node, NS.p, "txBody");
      if (txBody) {
        // Typical master defaults, since master text styles aren't read.
        const t = ph?.type;
        const defaults: TextDefaults =
          t === "title" || t === "ctrTitle"
            ? { pt: 40, center: t === "ctrTitle", bullets: false }
            : t === "subTitle"
              ? { pt: 24, center: true, bullets: false }
              : ph && (t === "body" || t === "obj")
                ? { pt: 24, center: false, bullets: true }
                : { pt: 18, center: false, bullets: false };
        shape.append(renderParagraphs(txBody, ctx, defaults));
      }
      if (fill || txBody?.textContent?.trim()) out.append(shape);
    }
  }
}

function readXfrmFrame(frame: Element): Box | null {
  const xfrm = kid(frame, NS.p, "xfrm");
  const off = kid(xfrm, NS.a, "off");
  const ext = kid(xfrm, NS.a, "ext");
  if (!off || !ext) return null;
  return { x: num(off.getAttribute("x")), y: num(off.getAttribute("y")), w: num(ext.getAttribute("cx")), h: num(ext.getAttribute("cy")) };
}

function background(part: Part | null): string | null {
  const bg = part?.doc.getElementsByTagNameNS(NS.p, "bg")[0];
  return bg ? color(kid(bg, NS.p, "bgPr")) : null;
}

export async function renderPresentation(blob: Blob, host: HTMLElement, label: (n: number, total: number) => string) {
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const pres = await loadPart(zip, "ppt/presentation.xml");
  if (!pres) throw new Error("not a presentation");
  const sz = pres.doc.getElementsByTagNameNS(NS.p, "sldSz")[0];
  const width = num(sz?.getAttribute("cx"), 9144000);
  const height = num(sz?.getAttribute("cy"), 6858000);

  const ids = [...pres.doc.getElementsByTagNameNS(NS.p, "sldId")].slice(0, MAX_SLIDES);
  const deck = document.createElement("div");
  deck.className = "deck";
  deck.style.setProperty("--ratio", String(width / height)); // the slideshow fits slides to the screen
  host.append(deck);

  for (const [i, id] of ids.entries()) {
    const path = pres.rels.get(id.getAttributeNS(NS.r, "id") ?? "");
    const slide = path ? await loadPart(zip, path) : null;
    if (!slide) continue;
    const layoutPath = [...slide.rels.values()].find((p) => p.includes("slideLayouts/"));
    const layout = layoutPath ? await loadPart(zip, layoutPath) : null;
    const masterPath = layout ? [...layout.rels.values()].find((p) => p.includes("slideMasters/")) : undefined;
    const master = masterPath ? await loadPart(zip, masterPath) : null;
    const ctx: Ctx = { zip, slide, layout, master, width, height, urls: [] };

    const figure = document.createElement("figure");
    figure.className = "slide-wrap";
    const stage = document.createElement("div");
    stage.className = "slide";
    stage.style.aspectRatio = `${width} / ${height}`;
    const bg = background(slide) ?? background(layout) ?? background(master);
    if (bg) stage.style.background = bg;
    const tree = slide.doc.getElementsByTagNameNS(NS.p, "spTree")[0];
    if (tree) await renderTree(tree, ctx, stage);
    const caption = document.createElement("figcaption");
    caption.textContent = label(i + 1, ids.length);
    figure.append(stage, caption);
    deck.append(figure);
  }
  return deck;
}
