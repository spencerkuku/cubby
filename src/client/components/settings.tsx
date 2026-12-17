import { useState } from "preact/hooks";
import type { ImportResult, PublicConfig } from "../../shared/types";
import { api } from "../api";
import { bytes } from "../format";
import { t } from "../i18n";
import { PasskeysPanel, SignOutEverywherePanel } from "./passkeys";
import { Icon } from "./ui";

export function SettingsPage({ config, onPasskeysChange }: { config: PublicConfig; onPasskeysChange: () => void }) {
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function onImport(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    setError(null);
    setResult(null);
    try {
      setResult(await api.importData(await file.text()));
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <>
      <h1 class="page-title">{t.navSettings}</h1>
      <p class="page-lede">{t.settingsLede}</p>

      <PasskeysPanel onChange={onPasskeysChange} />
      <SignOutEverywherePanel />

      <div class="panel">
        <h2>{t.backUp}</h2>
        <p>{t.backUpHelp}</p>
        <a class="btn" href="/api/export" download>
          <Icon name="download" /> {t.downloadBackup}
        </a>
      </div>

      <div class="panel">
        <h2>{t.restore}</h2>
        <p>{t.restoreHelp}</p>
        <label class="btn">
          <Icon name="upload" /> {t.chooseBackup}
          <input type="file" accept="application/json,.json" hidden onChange={onImport} />
        </label>
        {error && <p class="error" style="margin-top:10px">{error}</p>}
        {result && (
          <div style="margin-top:12px;font-size:14px">
            <p style="margin:0 0 6px;color:var(--ink)">
              {t.imported(result.imported, result.skipped.length)}
            </p>
            {result.skipped.length > 0 && (
              <ul class="muted" style="margin:0;padding-left:18px">
                {result.skipped.slice(0, 50).map((s) => (
                  <li>
                    <span class="mono">/{s.slug}</span> {s.reason}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <div class="panel">
        <h2>{t.thisDeployment}</h2>
        <dl class="kv">
          <dt>{t.shortLinks}</dt>
          <dd class="mono">{config.publicBase}</dd>
          <dt>{t.filesServedFrom}</dt>
          <dd class="mono">{config.filesBase}</dd>
          <dt>{t.maxFileSize}</dt>
          <dd>{bytes(config.maxFileSize)}</dd>
          <dt>{t.largeUploads}</dt>
          <dd>{t.largeUploadsValue(bytes(config.singleUploadMax), bytes(config.partSize))}</dd>
        </dl>
        <p style="margin-top:14px">
          {t.changeVarsA} <strong>{t.changeVarsPath}</strong>
          {t.changeVarsC}{" "}
          <code class="mono">ADMIN_TOKEN</code>
          {t.period}
        </p>
      </div>
    </>
  );
}
