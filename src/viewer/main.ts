// Standalone document viewer. Served at /<slug> (visitors) and /admin/view/<slug> (owner).
// It fetches the file once, renders it in the browser, and offers that same copy for download,
// so a view-limited file isn't counted twice.

import { extensionOf, previewKind, type PreviewKind } from "../shared/preview";
import "./viewer.css";

type Lang = "en" | "zh-TW";

const TEXT = {
  en: {
    loading: "Loading preview…",
    download: "Download",
    failed: "This file can't be previewed. Download it to open it.",
    notFound: "This file doesn't exist, has expired, or you don't have access to it.",
    lastView: "This file was set to be deleted after viewing, and this was the last view. Download it now if you need it.",
    sheetCut: (rows: number) => `Showing the first ${rows} rows.`,
    textCut: "The file is long; only the beginning is shown.",
    slide: (n: number, total: number) => `Slide ${n} of ${total}`,
    pptxNote: "Simplified preview: layout, text and images; animations and some formatting aren't shown.",
    play: "Play",
    show: { exit: "Exit slideshow", prev: "Previous slide", next: "Next slide" },
    legacy: "Older .doc / .ppt files can't be previewed. Download the file to open it.",
  },
  "zh-TW": {
    loading: "正在載入預覽…",
    download: "下載",
    failed: "這個檔案無法預覽，請下載後開啟。",
    notFound: "這個檔案不存在、已過期，或你沒有權限查看。",
    lastView: "這個檔案設定為看過即刪除，這是最後一次觀看。如有需要請立即下載。",
    sheetCut: (rows: number) => `只顯示前 ${rows} 列。`,
    textCut: "檔案太長，只顯示開頭部分。",
    slide: (n: number, total: number) => `第 ${n} / ${total} 張投影片`,
    pptxNote: "簡化預覽：顯示版面、文字與圖片；動畫和部分格式不會呈現。",
    play: "播放",
    show: { exit: "結束播放", prev: "上一張", next: "下一張" },
    legacy: "舊版 .doc / .ppt 檔案無法預覽，請下載後開啟。",
  },
} satisfies Record<Lang, unknown>;

function pickLang(): Lang {
  const chosen = document.cookie.match(/(?:^|;\s*)cubby_lang=([^;]+)/)?.[1];
  if (chosen === "en" || chosen === "zh-TW") return chosen;
  for (const l of navigator.languages ?? [navigator.language]) {
    if (l.toLowerCase().startsWith("zh")) return "zh-TW";
    if (l.toLowerCase().startsWith("en")) return "en";
  }
  return "en";
}

const lang = pickLang();
const t = TEXT[lang];
document.documentElement.lang = lang;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const view = $<HTMLElement>("view");

function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

function message(text: string, cls = "muted") {
  view.replaceChildren();
  const p = document.createElement("p");
  p.className = `msg ${cls}`;
  p.textContent = text;
  view.append(p);
}

/** File name from Content-Disposition (RFC 5987 form preferred). */
function filenameFrom(res: Response, fallback: string): string {
  const cd = res.headers.get("content-disposition") ?? "";
  const star = cd.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (star) {
    try {
      return decodeURIComponent(star);
    } catch {
      /* fall through */
    }
  }
  return cd.match(/filename="([^"]*)"/i)?.[1] ?? fallback;
}

/** Where the bytes come from: the owner API, or this public URL with ?raw. */
function source(): { url: string; slug: string } {
  const owner = location.pathname.match(/^\/admin\/view\/([^/]+)$/);
  if (owner) {
    const slug = decodeURIComponent(owner[1]!);
    return { url: `/api/items/${encodeURIComponent(slug)}/content`, slug };
  }
  const slug = decodeURIComponent(location.pathname.split("/")[1] ?? "");
  return { url: `${location.pathname}?raw`, slug };
}

async function main() {
  message(t.loading);
  const src = source();
  const headers: Record<string, string> = { "x-requested-with": "viewer" };
  // So the owner's stats show where the visitor came from (this fetch itself has no referrer).
  if (document.referrer) headers["x-viewer-referrer"] = document.referrer.slice(0, 500);
  const res = await fetch(src.url, { credentials: "same-origin", headers });
  if (!res.ok) {
    message(t.notFound, "error");
    return;
  }
  const blob = await res.blob();
  const filename = filenameFrom(res, src.slug);
  const contentType = res.headers.get("content-type") ?? "";
  document.title = filename;
  $("name").textContent = filename;
  $("meta").textContent = bytes(blob.size);

  // Download the copy we already have: never a second request (and never a second view).
  const link = $<HTMLAnchorElement>("download");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.textContent = t.download;
  link.hidden = false;

  if (res.headers.get("x-last-view") === "1") {
    const notice = $("notice");
    notice.textContent = t.lastView;
    notice.hidden = false;
  }

  const ext = extensionOf(filename);
  if (ext === "doc" || ext === "ppt") {
    message(t.legacy);
    return;
  }
  const kind: PreviewKind | null = previewKind(filename, contentType);
  try {
    view.replaceChildren();
    view.className = `kind-${kind}`;
    if (kind === "docx") await renderDocx(blob);
    else if (kind === "sheet") await renderSheet(blob, ext);
    else if (kind === "pptx") await renderPptx(blob);
    else if (kind === "text") await renderText(blob);
    else message(t.failed);
  } catch (err) {
    console.error(err);
    message(t.failed, "error");
  }
}

async function renderDocx(blob: Blob) {
  const { renderAsync } = await import("docx-preview");
  const host = document.createElement("div");
  host.className = "docx-host";
  view.append(host);
  await renderAsync(blob, host, undefined, {
    inWrapper: true,
    ignoreLastRenderedPageBreak: true,
    useBase64URL: false,
    renderChanges: false,
    renderComments: false,
  });
  fixSymbolBullets();
  // Word pages have a fixed paper width; scale them down to fit narrow screens.
  const fit = () => {
    const wrapper = host.querySelector<HTMLElement>(".docx-wrapper");
    const page = wrapper?.querySelector<HTMLElement>("section.docx");
    if (!wrapper || !page) return;
    wrapper.style.zoom = "1";
    const scale = Math.min(1, host.clientWidth / page.offsetWidth);
    wrapper.style.zoom = String(scale);
  };
  fit();
  new ResizeObserver(fit).observe(host);
}

/**
 * Word list bullets often use private-use characters from the Symbol / Wingdings fonts,
 * which browsers render as boxes. Swap the common ones for real Unicode characters.
 */
function fixSymbolBullets() {
  const map: Record<number, string> = {
    0xf0b7: "\u2022", 0xf0a7: "\u25aa", 0xf0d8: "\u27a2", 0xf0fc: "\u2713",
    0xf076: "\u2756", 0xf06e: "\u25a0", 0xf0a8: "\u25e6", 0xf02d: "\u2013",
  };
  for (const style of document.querySelectorAll("style")) {
    const css = style.textContent ?? "";
    if (!/[\uf000-\uf0ff]/.test(css)) continue;
    style.textContent = css.replace(/[\uf000-\uf0ff]/g, (ch) => map[ch.charCodeAt(0)] ?? "\u2022");
  }
}

const MAX_ROWS = 2000;
const MAX_COLS = 200;

async function renderSheet(blob: Blob, ext: string) {
  const XLSX = await import("xlsx");
  const wb =
    ext === "csv" || ext === "tsv"
      ? XLSX.read(await blob.text(), { type: "string", raw: true, FS: ext === "tsv" ? "\t" : undefined })
      : XLSX.read(await blob.arrayBuffer(), { type: "array", cellDates: true, dense: true });

  const tabs = document.createElement("div");
  tabs.className = "tabs";
  tabs.setAttribute("role", "tablist");
  const panel = document.createElement("div");
  panel.className = "sheet";
  view.append(tabs, panel);

  const show = (name: string) => {
    for (const b of tabs.children) b.setAttribute("aria-selected", String((b as HTMLElement).dataset.name === name));
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name]!, { header: 1, raw: false, blankrows: true, defval: "" });
    // Built with textContent, never HTML strings: cell values are untrusted.
    const table = document.createElement("table");
    const body = document.createElement("tbody");
    rows.slice(0, MAX_ROWS).forEach((row, r) => {
      const tr = document.createElement("tr");
      const th = document.createElement("th");
      th.textContent = String(r + 1);
      tr.append(th);
      for (const cell of row.slice(0, MAX_COLS)) {
        const td = document.createElement("td");
        td.textContent = cell === null || cell === undefined ? "" : String(cell);
        tr.append(td);
      }
      body.append(tr);
    });
    table.append(body);
    panel.replaceChildren(table);
    if (rows.length > MAX_ROWS) {
      const p = document.createElement("p");
      p.className = "muted small";
      p.textContent = t.sheetCut(MAX_ROWS);
      panel.append(p);
    }
  };

  for (const name of wb.SheetNames) {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "tab");
    b.dataset.name = name;
    b.textContent = name;
    b.addEventListener("click", () => show(name));
    tabs.append(b);
  }
  if (wb.SheetNames.length <= 1) tabs.hidden = true;
  if (wb.SheetNames[0]) show(wb.SheetNames[0]);
}

const MAX_TEXT = 2 * 1024 * 1024;

async function renderText(blob: Blob) {
  const cut = blob.size > MAX_TEXT;
  const text = new TextDecoder("utf-8").decode(await blob.slice(0, MAX_TEXT).arrayBuffer());
  const pre = document.createElement("pre");
  pre.className = "text";
  pre.textContent = text; // shown as source, never interpreted
  view.append(pre);
  if (cut) {
    const p = document.createElement("p");
    p.className = "muted small";
    p.textContent = t.textCut;
    view.append(p);
  }
}

async function renderPptx(blob: Blob) {
  const { renderPresentation } = await import("./pptx");
  const note = document.createElement("p");
  note.className = "muted small";
  note.textContent = t.pptxNote;
  view.append(note);
  const deck = await renderPresentation(blob, view, (n, total) => t.slide(n, total));
  const { setupSlideshow } = await import("./slideshow");
  setupSlideshow(deck, $<HTMLButtonElement>("play"), { play: t.play, ...t.show });
}

void main().catch((err) => {
  console.error(err);
  message(t.failed, "error");
});
