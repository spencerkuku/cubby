import { useState } from "preact/hooks";
import type { Inbox } from "../../shared/types";
import { api } from "../api";
import { bytes, expiryPresets, relative, shortUrl } from "../format";
import { t } from "../i18n";
import { CopyButton, Qr, toast, useAsync } from "./ui";

export function InboxesPage({ onShowReceived }: { onShowReceived: () => void }) {
  const { data: inboxes, error, reload } = useAsync(() => api.inboxes(), []);
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [maxFiles, setMaxFiles] = useState("");
  const [maxMb, setMaxMb] = useState("");
  const [expiry, setExpiry] = useState(String(7 * 86400));
  const [formError, setFormError] = useState<string | null>(null);
  const [qrFor, setQrFor] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);

  async function create(e: Event) {
    e.preventDefault();
    setFormError(null);
    try {
      const inbox = await api.createInbox({
        name: name.trim(),
        note: note.trim() || undefined,
        maxFiles: maxFiles ? Number(maxFiles) : null,
        maxFileSize: maxMb ? Math.round(Number(maxMb) * 1024 * 1024) : null,
        expiresIn: expiry ? Number(expiry) : null,
      });
      await navigator.clipboard.writeText(inbox.url).catch(() => {});
      toast(t.inboxCreated);
      setName("");
      setNote("");
      setMaxFiles("");
      setMaxMb("");
      reload();
    } catch (err) {
      setFormError((err as Error).message);
    }
  }

  async function remove(inbox: Inbox) {
    setConfirming(null);
    try {
      await api.deleteInbox(inbox.id);
    } catch (err) {
      return toast((err as Error).message);
    }
    toast(t.inboxRemoved);
    reload();
  }

  return (
    <>
      <h1 class="page-title">{t.navInboxes}</h1>
      <p class="page-lede">{t.inboxesLede}</p>

      <div class="panel">
        <h2>{t.createInbox}</h2>
        <form class="edit-grid" onSubmit={create}>
          <div class="form-row">
            <label class="field">
              {t.inboxTitle}
              <input class="input" required placeholder={t.inboxTitlePlaceholder} value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
            </label>
            <label class="field">
              {t.inboxMessage}
              <input class="input" placeholder={t.inboxMessagePlaceholder} value={note} onInput={(e) => setNote((e.target as HTMLInputElement).value)} />
            </label>
          </div>
          <div class="form-row">
            <label class="field">
              {t.maxFiles}
              <input class="input" type="number" min="1" placeholder={t.unlimited} value={maxFiles} onInput={(e) => setMaxFiles((e.target as HTMLInputElement).value)} />
            </label>
            <label class="field">
              {t.maxSizeMb}
              <input class="input" type="number" min="1" placeholder={t.noExtraLimit} value={maxMb} onInput={(e) => setMaxMb((e.target as HTMLInputElement).value)} />
            </label>
            <label class="field">
              {t.linkStops}
              <select class="select" value={expiry} onChange={(e) => setExpiry((e.target as HTMLSelectElement).value)}>
                {expiryPresets().map((p) => (
                  <option value={p.seconds ?? ""}>{p.label}</option>
                ))}
              </select>
            </label>
            <button type="submit" class="btn primary">
              {t.createInboxBtn}
            </button>
          </div>
          {formError && <p class="error">{formError}</p>}
        </form>
      </div>

      <div class="panel">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:8px">
          <h2>{t.activeInboxes}</h2>
          <button type="button" class="btn small" onClick={onShowReceived}>
            {t.seeReceived}
          </button>
        </div>
        {error && <p class="error">{error}</p>}
        {inboxes && inboxes.length === 0 && <p>{t.noInboxes}</p>}
        {inboxes && inboxes.length > 0 && (
          <table class="table">
            <thead>
              <tr>
                <th>{t.title}</th>
                <th>{t.received}</th>
                <th>{t.limits}</th>
                <th>{t.expires}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {inboxes.map((i) => (
                <>
                  <tr>
                    <td>
                      <div>{i.name}</div>
                      <div class="mono muted" style="font-size:12px">{shortUrl(i.url)}</div>
                    </td>
                    <td>
                      {i.filesReceived}
                      {i.maxFiles !== null && <span class="muted"> / {i.maxFiles}</span>}
                    </td>
                    <td class="muted">{i.maxFileSize ? t.each(bytes(i.maxFileSize)) : t.none}</td>
                    <td class="muted">{i.expiresAt ? relative(i.expiresAt) : t.never}</td>
                    <td style="white-space:nowrap">
                      <CopyButton text={i.url} />{" "}
                      <button type="button" class="btn small" onClick={() => setQrFor(qrFor === i.id ? null : i.id)}>
                        QR
                      </button>{" "}
                      {confirming === i.id ? (
                        <>
                          <button type="button" class="btn small ghost" onClick={() => setConfirming(null)}>
                            {t.cancel}
                          </button>{" "}
                          <button type="button" class="btn small danger" onClick={() => remove(i)}>
                            {t.confirmRemove}
                          </button>
                        </>
                      ) : (
                        <button type="button" class="btn small danger" onClick={() => setConfirming(i.id)}>
                          {t.remove}
                        </button>
                      )}
                    </td>
                  </tr>
                  {qrFor === i.id && (
                    <tr>
                      <td colSpan={5}>
                        <Qr value={i.url} />
                      </td>
                    </tr>
                  )}
                </>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
