import { html, raw } from "hono/html";
import type { HtmlEscapedString } from "hono/utils/html";
import { APP_NAME } from "../../shared/types";
import { slugPath } from "./slug";

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

export type PageLang = "en" | "zh-TW";

const EN = {
  notFoundTitle: "Not found",
  notFoundBody: "This link doesn't exist or has been removed.",
  goneTitle: "Link expired",
  goneBody: "This link has expired or reached its view limit.",
  slowTitle: "Slow down",
  slowBody: "Too many attempts. Please wait a minute and try again.",
  errorTitle: "Something went wrong",
  botTitle: "Not available to bots",
  botBody: "Automated crawlers and scrapers are not allowed here.",
  landingHeading: "Short links & file drops",
  landingBody: "This is a private link shortener and file host running on Cloudflare.",
  openDashboard: "Open dashboard",
  pwTitle: "Password required",
  pwBody: "This content is protected. Enter the password to continue.",
  pwLabel: "Password",
  unlock: "Unlock",
  wrongPassword: "Wrong password.",
  sharedTitle: "Shared with you",
  sharedBody: "Open this link in a browser to view it.",
  copy: "Copy",
  copied: "Copied",
  raw: "Raw",
  burned: "This paste was set to disappear after viewing. It has now been deleted — copy it if you need it.",
  bundleTitle: (n: number) => (n === 1 ? "1 file" : `${n} files`),
  download: "Download",
  downloadAll: "Download all",
  bundleLastView: "This link was set to disappear after viewing. Download the files now: they will be deleted within the hour.",
};

const ZH: typeof EN = {
  notFoundTitle: "找不到頁面",
  notFoundBody: "這個連結不存在或已被移除。",
  goneTitle: "連結已失效",
  goneBody: "這個連結已過期，或已達觀看次數上限。",
  slowTitle: "請稍候",
  slowBody: "嘗試次數太多，請稍候一分鐘再試。",
  errorTitle: "發生錯誤",
  botTitle: "不開放給自動程式",
  botBody: "這裡不允許爬蟲或自動抓取程式存取。",
  landingHeading: "短網址與檔案分享",
  landingBody: "這是架設在 Cloudflare 上的私人短網址與檔案分享服務。",
  openDashboard: "開啟管理後台",
  pwTitle: "需要密碼",
  pwBody: "這個內容受到密碼保護，請輸入密碼繼續。",
  pwLabel: "密碼",
  unlock: "解鎖",
  wrongPassword: "密碼錯誤。",
  sharedTitle: "有人分享內容給你",
  sharedBody: "請用瀏覽器開啟這個連結來查看內容。",
  copy: "複製",
  copied: "已複製",
  raw: "純文字",
  burned: "這則文字設定為看過即刪除，現在已經刪除了。如有需要請先複製保存。",
  bundleTitle: (n: number) => `${n} 個檔案`,
  download: "下載",
  downloadAll: "全部下載",
  bundleLastView: "這個連結設定為看過即刪除，請現在下載檔案：一小時內就會被刪除。",
};

export const pageText = (lang: PageLang) => (lang === "zh-TW" ? ZH : EN);

/** The dashboard's language choice (cubby_lang cookie) wins; otherwise the browser's preference. */
export function pickLang(cookieHeader: string | undefined | null, acceptLanguage: string | undefined | null): PageLang {
  const chosen = cookieHeader?.match(/(?:^|;\s*)cubby_lang=([^;]+)/)?.[1];
  if (chosen === "zh-TW" || chosen === "en") return chosen;
  for (const part of (acceptLanguage ?? "").split(",")) {
    const tag = part.split(";")[0]!.trim().toLowerCase();
    if (tag.startsWith("zh")) return "zh-TW";
    if (tag.startsWith("en")) return "en";
  }
  return "en";
}

const STYLE = `
:root{--bg:#edf0f4;--fg:#16213b;--muted:#5d6782;--card:#fff;--line:#d3d9e3;--accent:#f2551d;--accent-fg:#fff;--danger:#c52f22;
--mono:ui-monospace,SFMono-Regular,"JetBrains Mono",Menlo,monospace;--sans:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
@media (prefers-color-scheme:dark){:root{--bg:#0e1526;--fg:#e6eaf3;--muted:#a9b3c9;--card:#152039;--line:#26324f;--accent:#ff6a33;--danger:#ff6f5e}}
*{box-sizing:border-box}html,body{margin:0}
body{background:var(--bg);color:var(--fg);font:15px/1.55 var(--sans),"PingFang TC","Noto Sans TC","Microsoft JhengHei",sans-serif;min-height:100vh;display:flex;flex-direction:column}
main{flex:1;display:grid;place-items:center;padding:24px 16px}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:28px;width:100%;max-width:420px}
.wide{max-width:960px}
h1{font-size:20px;margin:0 0 6px;letter-spacing:-.01em}
p{margin:0 0 16px;color:var(--muted)}
.mark{display:flex;align-items:center;gap:8px;font-weight:700;font-size:14px;margin-bottom:18px}.mark::before{content:"";width:10px;height:10px;border-radius:50%;background:var(--accent)}
input{width:100%;padding:11px 12px;border-radius:9px;border:1px solid var(--line);background:var(--bg);color:var(--fg);font:inherit}
input:focus{outline:2px solid var(--accent);outline-offset:1px}
button,.btn{appearance:none;border:0;border-radius:9px;padding:10px 16px;font:600 14px var(--sans);background:var(--accent);color:var(--accent-fg);cursor:pointer;text-decoration:none;display:inline-block}
.btn.ghost{background:transparent;color:var(--fg);border:1px solid var(--line)}
form{display:grid;gap:12px}
.err{color:var(--danger);font-size:14px;margin:0}
footer{padding:16px;text-align:center;font:12px var(--mono);color:var(--muted)}
footer a{color:inherit}
`;

function layout(title: string, body: Html, opts: { head?: Html; nonce?: string; lang?: PageLang } = {}) {
  return html`<!doctype html>
<html lang="${opts.lang ?? "en"}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex, nofollow" />
    <title>${title}</title>
    <style nonce="${opts.nonce ?? ""}">${raw(STYLE)}</style>
    ${opts.head ?? ""}
  </head>
  <body>
    ${body}
    <footer>${APP_NAME}</footer>
  </body>
</html>`;
}

export function messagePage(title: string, message: string, nonce?: string, lang: PageLang = "en") {
  return layout(
    title,
    html`<main><div class="card"><span class="mark">${APP_NAME}</span><h1>${title}</h1><p>${message}</p></div></main>`,
    { nonce, lang },
  );
}

export function landingPage(nonce?: string, lang: PageLang = "en") {
  const s = pageText(lang);
  return layout(
    APP_NAME,
    html`<main>
      <div class="card">
        <span class="mark">${APP_NAME}</span>
        <h1>${s.landingHeading}</h1>
        <p>${s.landingBody}</p>
        <a class="btn" href="/admin">${s.openDashboard}</a>
      </div>
    </main>`,
    { nonce, lang },
  );
}

export function passwordPage(slug: string, wrong: boolean, nonce?: string, lang: PageLang = "en") {
  const s = pageText(lang);
  return layout(
    s.pwTitle,
    html`<main>
      <div class="card">
        <span class="mark">${APP_NAME}</span>
        <h1>${s.pwTitle}</h1>
        <p>${s.pwBody}</p>
        <form method="post" action="${slugPath(slug)}/unlock">
          <input type="password" name="password" autocomplete="current-password" autofocus required aria-label="${s.pwLabel}" />
          ${wrong ? html`<p class="err" role="alert">${s.wrongPassword}</p>` : ""}
          <button type="submit">${s.unlock}</button>
        </form>
      </div>
    </main>`,
    { nonce, lang },
  );
}

/** Shown to link-preview bots for view-limited items so they don't use up a view. */
export function botPage(nonce?: string, lang: PageLang = "en") {
  const s = pageText(lang);
  return messagePage(s.sharedTitle, s.sharedBody, nonce, lang);
}

const HLJS = "https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.11.1";

export const PASTE_CSP = (nonce: string) =>
  [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    `style-src 'nonce-${nonce}' https://cdnjs.cloudflare.com`,
    "img-src 'self' data:",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");

export function pastePage(p: { slug: string; title: string; content: string; language: string | null; nonce: string; burned: boolean; lang?: PageLang }) {
  const s = pageText(p.lang ?? "en");
  const lang = p.language && /^[a-z0-9+#-]{1,30}$/i.test(p.language) ? p.language : null;
  const head = html`
    <link rel="stylesheet" href="${HLJS}/styles/github.min.css" integrity="sha384-eFTL69TLRZTkNfYZOLM+G04821K1qZao/4QLJbet1pP4tcF+fdXq/9CdqAbWRl/L" crossorigin="anonymous" media="(prefers-color-scheme: light)" />
    <link rel="stylesheet" href="${HLJS}/styles/github-dark.min.css" integrity="sha384-wH75j6z1lH97ZOpMOInqhgKzFkAInZPPSPlZpYKYTOqsaizPvhQZmAtLcPKXpLyH" crossorigin="anonymous" media="(prefers-color-scheme: dark)" />
    <style nonce="${p.nonce}">
      main{place-items:start center}
      .bar{display:flex;gap:8px;align-items:center;justify-content:space-between;margin-bottom:14px;flex-wrap:wrap}
      .bar h1{margin:0;font-size:17px;overflow-wrap:anywhere}
      .tools{display:flex;gap:8px}
      .tools .btn{padding:7px 12px;font-size:13px}
      pre{margin:0;border:1px solid var(--line);border-radius:12px;overflow:auto;max-height:80vh}
      pre code.hljs{padding:16px;font:13px/1.6 var(--mono);background:var(--card)}
      code{font:13px/1.6 var(--mono)}
      .notice{font-size:13px;color:var(--danger);margin:0 0 12px}
    </style>`;
  const body = html`<main>
    <div class="card wide">
      <div class="bar">
        <h1>${p.title}</h1>
        <div class="tools">
          <button class="btn ghost" id="copy" type="button" data-copied="${s.copied}">${s.copy}</button>
          ${p.burned ? "" : html`<a class="btn ghost" href="${slugPath(p.slug)}/raw">${s.raw}</a>`}
        </div>
      </div>
      ${p.burned ? html`<p class="notice">${s.burned}</p>` : ""}
      <pre><code id="code" class="${lang ? `language-${lang}` : ""}">${p.content}</code></pre>
    </div>
  </main>
  <script src="${HLJS}/highlight.min.js" integrity="sha384-RH2xi4eIQ/gjtbs9fUXM68sLSi99C7ZWBRX1vDrVv6GQXRibxXLbwO2NGZB74MbU" crossorigin="anonymous" nonce="${p.nonce}"></script>
  <script nonce="${p.nonce}">
    const code = document.getElementById("code");
    if (window.hljs && !code.classList.contains("nohighlight") && code.textContent.length < 200000) hljs.highlightElement(code);
    document.getElementById("copy").addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      const label = btn.textContent;
      await navigator.clipboard.writeText(code.textContent);
      btn.textContent = btn.dataset.copied;
      setTimeout(() => (btn.textContent = label), 1500);
    });
  </script>`;
  return layout(p.title, body, { head, nonce: p.nonce, lang: p.lang });
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

/** Allows only this page's own inline script (the "download all" button). */
export const BUNDLE_CSP = (nonce: string) =>
  `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src 'self' data:; form-action 'none'; base-uri 'none'; frame-ancestors 'none'`;

export function bundlePage(p: { slug: string; files: { slug: string; filename: string; size: number }[]; nonce: string; lastView: boolean; lang?: PageLang }) {
  const s = pageText(p.lang ?? "en");
  const total = p.files.reduce((sum, f) => sum + f.size, 0);
  const base = slugPath(p.slug);
  const head = html`<style nonce="${p.nonce}">
    main{place-items:start center}
    .bar{display:flex;gap:8px;align-items:center;justify-content:space-between;margin-bottom:14px;flex-wrap:wrap}
    .bar h1{margin:0;font-size:17px}
    .bar p{margin:0;font-size:13px}
    ul{list-style:none;margin:0;padding:0;border:1px solid var(--line);border-radius:12px;overflow:hidden}
    li{display:flex;gap:10px;align-items:center;padding:10px 14px;border-top:1px solid var(--line)}
    li:first-child{border-top:0}
    .name{flex:1;min-width:0;overflow-wrap:anywhere;color:var(--fg)}
    .size{color:var(--muted);font:12px var(--mono);white-space:nowrap}
    li .btn{padding:6px 11px;font-size:13px}
    .notice{font-size:13px;color:var(--danger);margin:0 0 12px}
  </style>`;
  const body = html`<main>
    <div class="card wide">
      <span class="mark">${APP_NAME}</span>
      <div class="bar">
        <div>
          <h1>${s.bundleTitle(p.files.length)}</h1>
          <p>${formatBytes(total)}</p>
        </div>
        ${p.files.length > 1 ? html`<button type="button" id="all">${s.downloadAll}</button>` : ""}
      </div>
      ${p.lastView ? html`<p class="notice">${s.bundleLastView}</p>` : ""}
      <ul>
        ${p.files.map(
          (f) => html`<li>
            <a class="name" href="${base}${slugPath(f.slug)}" target="_blank" rel="noreferrer">${f.filename}</a>
            <span class="size">${formatBytes(f.size)}</span>
            <a class="btn ghost" href="${base}${slugPath(f.slug)}?download" data-download>${s.download}</a>
          </li>`,
        )}
      </ul>
    </div>
  </main>
  <script nonce="${p.nonce}">
    const all = document.getElementById("all");
    if (all) all.addEventListener("click", async () => {
      all.disabled = true;
      for (const a of document.querySelectorAll("a[data-download]")) {
        const link = document.createElement("a");
        link.href = a.href;
        link.download = "";
        document.body.appendChild(link);
        link.click();
        link.remove();
        // Browsers drop downloads started too close together.
        await new Promise((r) => setTimeout(r, 600));
      }
      all.disabled = false;
    });
  </script>`;
  return layout(s.bundleTitle(p.files.length), body, { head, nonce: p.nonce, lang: p.lang });
}

/**
 * `formAnywhere` is for the password prompt: after unlocking, a short link redirects to its
 * (external) destination, and browsers apply form-action to every hop of that redirect chain.
 */
export const PAGE_CSP = (nonce: string, formAnywhere = false) =>
  `default-src 'none'; style-src 'nonce-${nonce}'; img-src 'self' data:; form-action ${formAnywhere ? "'self' https: http:" : "'self'"}; base-uri 'none'; frame-ancestors 'none'`;
