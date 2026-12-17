import { useState } from "preact/hooks";
import { api } from "../api";
import { relative } from "../format";
import { t } from "../i18n";
import { addPasskey, passkeysSupported, suggestedPasskeyName } from "../passkey";
import { toast, useAsync } from "./ui";

/** Settings: the passkeys that can sign in to this dashboard. */
export function PasskeysPanel({ onChange }: { onChange: () => void }) {
  const { data: passkeys, error, reload } = useAsync(() => api.passkeys(), []);
  const [name, setName] = useState(suggestedPasskeyName);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const supported = passkeysSupported();
  const host = location.hostname;

  async function add(e: Event) {
    e.preventDefault();
    setFormError(null);
    setBusy(true);
    try {
      await addPasskey(name.trim());
      toast(t.passkeyAdded);
      reload();
      onChange();
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setConfirming(null);
    try {
      await api.deletePasskey(id);
    } catch (err) {
      return toast((err as Error).message);
    }
    toast(t.passkeyRemoved);
    reload();
    onChange();
  }

  return (
    <div class="panel">
      <h2>{t.passkeys}</h2>
      <p>{t.passkeysHelp}</p>

      {error && <p class="error">{error}</p>}
      {passkeys && passkeys.length === 0 && <p class="muted">{t.noPasskeys}</p>}
      {passkeys && passkeys.length > 0 && (
        <table class="table" style="margin-bottom:16px">
          <thead>
            <tr>
              <th>{t.name}</th>
              <th>{t.passkeyAddedOn}</th>
              <th>{t.lastUsed}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {passkeys.map((p) => (
              <tr>
                <td>
                  {p.name} <span class="tag">{p.synced ? t.passkeySynced : t.passkeySingleDevice}</span>{" "}
                  {p.rpId !== host && <span class="tag warn">{t.passkeyOtherHost(p.rpId)}</span>}
                </td>
                <td class="muted">{relative(p.createdAt)}</td>
                <td class="muted">{p.lastUsedAt ? relative(p.lastUsedAt) : t.never}</td>
                <td style="white-space:nowrap">
                  {confirming === p.id ? (
                    <>
                      <button type="button" class="btn small ghost" onClick={() => setConfirming(null)}>
                        {t.cancel}
                      </button>{" "}
                      <button type="button" class="btn small danger" onClick={() => remove(p.id)}>
                        {t.confirmRemove}
                      </button>
                    </>
                  ) : (
                    <button type="button" class="btn small danger" onClick={() => setConfirming(p.id)}>
                      {t.remove}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {supported ? (
        <form class="form-row" onSubmit={add}>
          <label class="field">
            {t.name}
            <input class="input" required maxLength={60} placeholder={t.passkeyNamePlaceholder} value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
          </label>
          <button type="submit" class="btn primary" disabled={busy}>
            {busy ? t.passkeyAdding : t.addPasskey}
          </button>
        </form>
      ) : (
        <p class="muted">{t.passkeyUnsupported}</p>
      )}
      {formError && <p class="error" role="alert" style="margin-top:10px">{formError}</p>}
      <p class="muted" style="margin-top:14px;font-size:13px">
        {t.passkeyDomainNote(host)}
      </p>
    </div>
  );
}

/** Settings: end every other dashboard session. */
export function SignOutEverywherePanel() {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  async function run() {
    setConfirming(false);
    setBusy(true);
    try {
      await api.signOutEverywhere();
      toast(t.signedOutOthers);
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="panel">
      <h2>{t.signOutEverywhere}</h2>
      <p>{t.signOutEverywhereHelp}</p>
      {confirming ? (
        <>
          <button type="button" class="btn ghost" onClick={() => setConfirming(false)}>
            {t.cancel}
          </button>{" "}
          <button type="button" class="btn danger" onClick={run}>
            {t.confirmSignOutOthers}
          </button>
        </>
      ) : (
        <button type="button" class="btn danger" disabled={busy} onClick={() => setConfirming(true)}>
          {t.signOutOthers}
        </button>
      )}
    </div>
  );
}
