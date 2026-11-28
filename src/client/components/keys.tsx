import { useState } from "preact/hooks";
import type { CreatedApiKey, PublicConfig } from "../../shared/types";
import { api } from "../api";
import { relative } from "../format";
import { t } from "../i18n";
import { CopyButton, Icon, toast, useAsync } from "./ui";

function downloadJson(name: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function shareXFiles(base: string, token: string) {
  return {
    Version: "17.0.0",
    Name: `${new URL(base).host} files`,
    DestinationType: "ImageUploader, TextUploader, FileUploader",
    RequestMethod: "POST",
    RequestURL: `${base}/api/upload`,
    Parameters: { filename: "{filename}" },
    Headers: { Authorization: `Bearer ${token}` },
    Body: "Binary",
    URL: "{json:url}",
    ErrorMessage: "{json:error}",
  };
}

function shareXLinks(base: string, token: string) {
  return {
    Version: "17.0.0",
    Name: `${new URL(base).host} links`,
    DestinationType: "URLShortener",
    RequestMethod: "POST",
    RequestURL: `${base}/api/links`,
    Headers: { Authorization: `Bearer ${token}` },
    Body: "JSON",
    Data: '{"url":"{input}"}',
    URL: "{json:url}",
    ErrorMessage: "{json:error}",
  };
}

type Tool = "curl" | "sharex" | "shortcuts";

function Integrations({ base, token }: { base: string; token: string }) {
  const [tool, setTool] = useState<Tool>("curl");
  const shown = token || "YOUR_API_KEY";
  const curl = `# ${t.curlSaveKey}
export DROP_KEY="${shown}"

# ${t.curlUpload}
curl -sT photo.jpg -H "Authorization: Bearer $DROP_KEY" \\
  "${base}/api/files/photo.jpg" | jq -r .url

# ${t.curlShorten}
curl -s -H "Authorization: Bearer $DROP_KEY" -H "content-type: application/json" \\
  -d '{"url":"https://example.com/a/very/long/path"}' "${base}/api/links" | jq -r .url

# ${t.curlBurn}
cat build.log | curl -s -X PUT --data-binary @- -H "Authorization: Bearer $DROP_KEY" \\
  "${base}/api/files/build.log?maxViews=1" | jq -r .url

# ${t.curlFn}
drop() { curl -sT "$1" -H "Authorization: Bearer $DROP_KEY" \\
  "${base}/api/files/$(basename "$1" | jq -sRr @uri)" | jq -r .url; }`;

  return (
    <div class="panel">
      <h2>{t.toolsTitle}</h2>
      <p>{t.toolsLede}</p>
      <div class="chips" role="group" aria-label={t.tool}>
        {(
          [
            ["curl", t.terminal],
            ["sharex", "ShareX"],
            ["shortcuts", t.iosShortcuts],
          ] as [Tool, string][]
        ).map(([t, label]) => (
          <button type="button" class="chip" aria-pressed={tool === t} onClick={() => setTool(t)}>
            {label}
          </button>
        ))}
      </div>

      {tool === "curl" && (
        <>
          <pre class="code">{curl}</pre>
          <div style="margin-top:8px">
            <CopyButton text={curl} label={t.copyCommands} />
          </div>
        </>
      )}

      {tool === "sharex" && (
        <div style="margin-top:12px">
          <p>{t.sharexLede(new URL(base).host)}</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button type="button" class="btn" disabled={!token} onClick={() => downloadJson(`${new URL(base).host}-files.sxcu`, shareXFiles(base, token))}>
              <Icon name="download" /> {t.sharexFiles}
            </button>
            <button type="button" class="btn" disabled={!token} onClick={() => downloadJson(`${new URL(base).host}-links.sxcu`, shareXLinks(base, token))}>
              <Icon name="download" /> {t.sharexLinks}
            </button>
          </div>
          {!token && <p class="muted" style="margin-top:10px">{t.sharexNeedKey}</p>}
        </div>
      )}

      {tool === "shortcuts" && (
        <ol style="margin:12px 0 0;padding-left:20px;display:grid;gap:6px;font-size:14px;color:var(--ink-2)">
          <li>
            {t.sc1a} <strong>{t.sc1b}</strong> {t.sc1c}
          </li>
          <li>
            {t.sc2a} <strong>{t.sc2b}</strong> {t.sc2c} <code class="mono">{base}/api/upload</code>
            {t.sc2d} <strong>POST</strong>
            {t.period}
          </li>
          <li>
            {t.sc3a} <code class="mono">Authorization</code> = <code class="mono">Bearer {shown}</code>
            {t.period}
          </li>
          <li>
            {t.sc4a} <strong>{t.sc4b}</strong> {t.sc4c} <em>{t.sc4d}</em>
            {t.period}
          </li>
          <li>
            {t.sc5a} <strong>{t.sc5b}</strong> {t.sc5c} <code class="mono">url</code>
            {t.sc5d} <strong>{t.sc5e}</strong>
            {t.period}
          </li>
        </ol>
      )}
    </div>
  );
}

export function KeysPage({ config }: { config: PublicConfig }) {
  const { data: keys, error, reload } = useAsync(() => api.keys(), []);
  const [name, setName] = useState("");
  const [scope, setScope] = useState<"upload" | "full">("upload");
  const [created, setCreated] = useState<CreatedApiKey | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);

  async function create(e: Event) {
    e.preventDefault();
    setFormError(null);
    try {
      const key = await api.createKey(name.trim(), scope);
      setCreated(key);
      setName("");
      reload();
    } catch (err) {
      setFormError((err as Error).message);
    }
  }

  async function revoke(id: string) {
    setConfirming(null);
    try {
      await api.deleteKey(id);
    } catch (err) {
      return toast((err as Error).message);
    }
    if (created?.id === id) setCreated(null);
    toast(t.keyRevoked);
    reload();
  }

  return (
    <>
      <h1 class="page-title">{t.navKeys}</h1>
      <p class="page-lede">{t.keysLede}</p>

      <div class="panel">
        <h2>{t.createKey}</h2>
        <form class="form-row" onSubmit={create}>
          <label class="field">
            {t.name}
            <input class="input" required placeholder={t.keyNamePlaceholder} value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
          </label>
          <label class="field">
            {t.access}
            <select class="select" value={scope} onChange={(e) => setScope((e.target as HTMLSelectElement).value as "upload" | "full")}>
              <option value="upload">{t.scopeUpload}</option>
              <option value="full">{t.scopeFullLong}</option>
            </select>
          </label>
          <button type="submit" class="btn primary">
            {t.createKeyBtn}
          </button>
        </form>
        {formError && <p class="error" style="margin-top:10px">{formError}</p>}
        {created && (
          <div class="secret">
            <strong>{t.copyKeyNow}</strong>
            <code>{created.token}</code>
            <CopyButton text={created.token} label={t.copyKey} />
          </div>
        )}
      </div>

      <Integrations base={config.publicBase} token={created?.token ?? ""} />

      <div class="panel">
        <h2>{t.yourKeys}</h2>
        {error && <p class="error">{error}</p>}
        {keys && keys.length === 0 && <p>{t.noKeys}</p>}
        {keys && keys.length > 0 && (
          <table class="table">
            <thead>
              <tr>
                <th>{t.name}</th>
                <th>{t.key}</th>
                <th>{t.access}</th>
                <th>{t.lastUsed}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {keys.map((k) => (
                <tr>
                  <td>{k.name}</td>
                  <td class="mono muted">{k.prefix}…</td>
                  <td>{k.scope === "full" ? t.scopeFull : t.scopeUpload}</td>
                  <td class="muted">{k.lastUsedAt ? relative(k.lastUsedAt) : t.never}</td>
                  <td style="white-space:nowrap">
                    {confirming === k.id ? (
                      <>
                        <button type="button" class="btn small ghost" onClick={() => setConfirming(null)}>
                          {t.cancel}
                        </button>{" "}
                        <button type="button" class="btn small danger" onClick={() => revoke(k.id)}>
                          {t.confirmRevoke}
                        </button>
                      </>
                    ) : (
                      <button type="button" class="btn small danger" onClick={() => setConfirming(k.id)}>
                        {t.revoke}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
