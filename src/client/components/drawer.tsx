import { useEffect, useRef, useState } from "preact/hooks";
import { SINGLE_UPLOAD_MAX, type Item, type ItemStats, type UpdateItemRequest } from "../../shared/types";
import { ApiError, api } from "../api";
import { bytes, dateTime, displayUrl, relative } from "../format";
import { t } from "../i18n";
import { previewableKind } from "../../shared/preview";
import { uploadFile } from "../upload";
import { VisitLog } from "./visits";
import { CopyButton, Icon, Qr, downloadQr, kindLabel, toast, useAsync } from "./ui";

function toLocalInput(ms: number | null): string {
  if (!ms) return "";
  const d = new Date(ms);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

const isPdf = (contentType: string) => contentType.split(";")[0]!.trim().toLowerCase() === "application/pdf";

function Preview({ item }: { item: Item }) {
  if (item.kind !== "file" || item.status !== "ready") return null;
  // The owner endpoint never counts a view and works for private / protected files.
  // The URL doesn't change when the file is replaced, so the version keeps the preview fresh.
  const v = `v=${item.updatedAt}`;
  const src = `/api/items/${encodeURIComponent(item.slug)}/content?${v}`;
  const type = item.contentType ?? "";
  if (/^image\/(png|jpeg|gif|webp|avif|bmp)/.test(type)) {
    return (
      <div class="preview">
        <img src={src} alt={item.filename ?? ""} loading="lazy" />
      </div>
    );
  }
  if (/^video\//.test(type)) {
    return (
      <div class="preview">
        <video src={src} controls preload="metadata" />
      </div>
    );
  }
  if (/^audio\//.test(type)) {
    return (
      <div class="preview">
        <audio src={src} controls preload="metadata" />
      </div>
    );
  }
  if (isPdf(type)) {
    // The browser's own PDF viewer; the owner API serves PDFs (and only PDFs) inline on request.
    const pdf = `${src}&inline`;
    return (
      <div class="preview doc-preview">
        <iframe src={pdf} title={t.docPreview} loading="lazy" />
        <a class="btn small" href={pdf} target="_blank" rel="noreferrer">
          {t.openInNewTab}
        </a>
      </div>
    );
  }
  if (previewableKind(item.filename, item.contentType, item.size)) {
    // Word / Excel / PowerPoint / text: the sandboxed viewer page, fed by the owner API.
    const viewer = `/admin/view/${encodeURIComponent(item.slug)}?${v}`;
    return (
      <div class="preview doc-preview">
        <iframe src={viewer} title={t.docPreview} loading="lazy" allow="fullscreen" />
        <a class="btn small" href={viewer} target="_blank" rel="noreferrer">
          {t.openInNewTab}
        </a>
      </div>
    );
  }
  return null;
}

/** The files of a bundle, with owner downloads (which never count a view). */
function BundleFiles({ files, onReplace, busy }: { files: Item[]; onReplace: (file: Item) => void; busy: boolean }) {
  return (
    <ul class="bundle-files">
      {files.map((f) => {
        const content = `/api/items/${encodeURIComponent(f.slug)}/content`;
        const viewable = isPdf(f.contentType ?? "")
          ? `${content}?inline`
          : previewableKind(f.filename, f.contentType, f.size)
            ? `/admin/view/${encodeURIComponent(f.slug)}`
            : null;
        return (
          <li>
            <Icon name="file" size={14} />
            <span class="bundle-name">{f.filename ?? f.slug}</span>
            <span class="muted">{bytes(f.size)}</span>
            {viewable && (
              <a class="btn small ghost" href={viewable} target="_blank" rel="noreferrer" aria-label={`${t.openInNewTab}: ${f.filename ?? f.slug}`}>
                <Icon name="eye" size={14} />
              </a>
            )}
            <a class="btn small ghost" href={content} aria-label={`${t.download}: ${f.filename ?? f.slug}`}>
              <Icon name="download" size={14} />
            </a>
            <button
              type="button"
              class="btn small ghost"
              disabled={busy}
              title={t.replaceFile}
              aria-label={`${t.replaceFile}: ${f.filename ?? f.slug}`}
              onClick={() => onReplace(f)}
            >
              <Icon name="swap" size={14} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Stats({ slug }: { slug: string }) {
  const { data, error } = useAsync<ItemStats>(() => api.stats(slug, 30), [slug]);
  if (error) return <p class="error">{error}</p>;
  if (!data) return <p class="muted">{t.loading}</p>;
  const max = Math.max(1, ...data.daily.map((d) => d.count));
  const w = 100 / data.daily.length;
  return (
    <>
      <p style="margin:0 0 8px">
        <strong>{data.total}</strong> <span class="muted">{t.visitsLast30}</span>
      </p>
      <svg class="chart" viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label={t.dailyVisits}>
        {data.daily.map((d, i) => {
          const h = d.count ? Math.max(2, (d.count / max) * 38) : 1;
          return (
            <rect class={d.count ? "" : "zero"} x={i * w + w * 0.15} y={40 - h} width={w * 0.7} height={h} rx="0.4">
              <title>
                {d.day}: {d.count}
              </title>
            </rect>
          );
        })}
      </svg>
      {data.total > 0 && (
        <div class="top-lists">
          {(
            [
              [t.countries, data.countries],
              [t.referrers, data.referrers],
              [t.devices, data.devices],
            ] as const
          ).map(([label, rows]) => (
            <div>
              <h4>{label}</h4>
              <ol>
                {rows.map((r) => (
                  <li>
                    <span>{r.value}</span>
                    <span class="muted">{r.count}</span>
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

export function Drawer({
  item,
  onClose,
  onChange,
  onDelete,
}: {
  item: Item;
  onClose: () => void;
  onChange: (item: Item) => void;
  onDelete: (slug: string) => void;
}) {
  const [target, setTarget] = useState(item.target ?? "");
  const [note, setNote] = useState(item.note ?? "");
  const [maxViews, setMaxViews] = useState(item.maxViews?.toString() ?? "");
  const [expires, setExpires] = useState(toLocalInput(item.expiresAt));
  const [isPrivate, setPrivate] = useState(item.isPrivate);
  const [newPassword, setNewPassword] = useState("");
  const [removePassword, setRemovePassword] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // A bundle's files come only from the single-item fetch below, not from the list's rows.
  const [files, setFiles] = useState<Item[] | null>(item.files ?? null);
  // Replacing a file: pick one, confirm, then upload it over the old one.
  const picker = useRef<HTMLInputElement>(null);
  const replaceTarget = useRef<Item | null>(null);
  const [replaceError, setReplaceError] = useState<string | null>(null);
  const [replacing, setReplacing] = useState<{ target: Item; file: File; loaded: number | null; abort: AbortController } | null>(null);

  useEffect(() => {
    setTarget(item.target ?? "");
    setNote(item.note ?? "");
    setMaxViews(item.maxViews?.toString() ?? "");
    setExpires(toLocalInput(item.expiresAt));
    setPrivate(item.isPrivate);
    setNewPassword("");
    setRemovePassword(false);
    setConfirmDelete(false);
    setError(null);
    setFiles(null);
    setReplacing(null);
    setReplaceError(null);
  }, [item.slug]);

  // Leaving the item cancels a replacement in flight; the old file is untouched until it completes.
  const replaceAbort = useRef<AbortController | null>(null);
  replaceAbort.current = replacing?.abort ?? null;
  useEffect(() => () => replaceAbort.current?.abort(), [item.slug]);

  // The list can be stale (another tab deleted it, a burn-after-reading view used it up,
  // it expired). Re-check on open and drop it from the list if it's gone.
  useEffect(() => {
    let alive = true;
    api.item(item.slug).then(
      (fresh) => {
        if (!alive) return;
        setFiles(fresh.files ?? null);
        onChange(fresh);
      },
      (err) => {
        if (!alive || !(err instanceof ApiError) || err.status !== 404) return;
        toast(t.errItemGone);
        onDelete(item.slug);
      },
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.slug]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function save(e: Event) {
    e.preventDefault();
    const patch: UpdateItemRequest = {};
    if (item.kind === "link" && target !== item.target) patch.target = target;
    if (note !== (item.note ?? "")) patch.note = note || null;
    const mv = maxViews ? Number(maxViews) : null;
    if (mv !== item.maxViews) patch.maxViews = mv;
    const exp = expires ? new Date(expires).getTime() : null;
    if (exp !== item.expiresAt && toLocalInput(exp) !== toLocalInput(item.expiresAt)) patch.expiresAt = exp;
    if (isPrivate !== item.isPrivate) patch.private = isPrivate;
    if (removePassword) patch.password = null;
    else if (newPassword) patch.password = newPassword;
    if (Object.keys(patch).length === 0) return toast(t.noChanges);

    setSaving(true);
    setError(null);
    try {
      const updated = await api.updateItem(item.slug, patch);
      onChange(updated);
      setNewPassword("");
      setRemovePassword(false);
      toast(t.changesSaved);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  function pickReplacement(target: Item) {
    replaceTarget.current = target;
    picker.current?.click();
  }

  function onPicked(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    setReplaceError(null);
    if (file && replaceTarget.current) setReplacing({ target: replaceTarget.current, file, loaded: null, abort: new AbortController() });
  }

  async function replace() {
    if (!replacing) return;
    const { target, file, abort } = replacing;
    setReplacing({ ...replacing, loaded: 0 });
    try {
      const updated = (await uploadFile(
        file,
        {},
        { replace: target.slug, singleUploadMax: SINGLE_UPLOAD_MAX },
        (loaded) => setReplacing((r) => (r && r.abort === abort ? { ...r, loaded } : r)),
        abort.signal,
      )) as Item;
      if (abort.signal.aborted) return;
      if (target.slug === item.slug) onChange(updated);
      else {
        // A file of this bundle: reload the bundle for its new size and file list.
        const fresh = await api.item(item.slug);
        setFiles(fresh.files ?? null);
        onChange(fresh);
      }
      toast(t.replaced);
    } catch (err) {
      if (!abort.signal.aborted) setReplaceError((err as Error).message);
    } finally {
      setReplacing((r) => (r && r.abort === abort ? null : r));
    }
  }

  function cancelReplace() {
    replacing?.abort.abort();
    setReplacing(null);
  }

  async function remove() {
    try {
      await api.deleteItem(item.slug);
      toast(t.deleted(item.slug));
      onDelete(item.slug);
    } catch (err) {
      setError((err as Error).message);
    }
  }


  return (
    <>
      <div class="scrim" onClick={onClose} />
      <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title">
        <header>
          <div>
            <div class="muted" style="font-size:13px">{item.kind === "link" ? t.shortLink : kindLabel(item.kind)}</div>
            <h2 id="drawer-title">/{item.slug}</h2>
          </div>
          <button type="button" class="btn ghost" aria-label={t.close} onClick={onClose}>
            <Icon name="x" />
          </button>
        </header>

        <div class="qr-wrap">
          <Qr value={item.url} />
          <div style="display:grid;gap:8px;min-width:0">
            <a class="mono" href={item.url} target="_blank" rel="noreferrer" style="overflow-wrap:anywhere">
              {displayUrl(item.url)}
            </a>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              <CopyButton text={item.url} />
              <button type="button" class="btn small" onClick={() => downloadQr(item.url, item.slug)}>
                <Icon name="download" /> QR
              </button>
              {item.kind !== "link" && item.kind !== "bundle" && (
                <a class="btn small" href={`/api/items/${encodeURIComponent(item.slug)}/content`}>
                  <Icon name="download" /> {t.download}
                </a>
              )}
              {item.kind === "file" && item.status === "ready" && (
                <button type="button" class="btn small" disabled={replacing !== null} onClick={() => pickReplacement(item)}>
                  <Icon name="swap" /> {t.replaceFile}
                </button>
              )}
            </div>
          </div>
        </div>

        <section>
          <input ref={picker} type="file" hidden onChange={onPicked} />
          {replacing && (
            <div class="queue-row replace-row">
              {replacing.loaded === null ? (
                <>
                  <span>
                    <strong>{t.replaceConfirm(replacing.target.filename ?? replacing.target.slug, replacing.file.name)}</strong>{" "}
                    <span class="muted">{bytes(replacing.file.size)}</span>
                  </span>
                  <span style="display:flex;gap:6px">
                    <button type="button" class="btn small ghost" onClick={cancelReplace}>
                      {t.cancel}
                    </button>
                    <button type="button" class="btn small primary" onClick={replace}>
                      {t.replaceNow}
                    </button>
                  </span>
                  <span class="muted replace-hint">{t.replaceHint}</span>
                </>
              ) : (
                <>
                  <span>
                    <strong>{t.replacing(replacing.file.name)}</strong> <span class="muted">{bytes(replacing.file.size)}</span>
                  </span>
                  <span>
                    <span class="muted mono">{Math.floor((replacing.loaded / Math.max(replacing.file.size, 1)) * 100)}%</span>{" "}
                    <button type="button" class="btn small ghost" onClick={cancelReplace}>
                      {t.cancel}
                    </button>
                  </span>
                  <div class="bar">
                    <span style={{ width: `${(replacing.loaded / Math.max(replacing.file.size, 1)) * 100}%` }} />
                  </div>
                </>
              )}
            </div>
          )}
          {replaceError && <p class="error">{replaceError}</p>}
          <Preview item={item} />
          {item.kind === "bundle" && (
            <>
              <h3>
                {t.bundleFiles} <span class="muted">({t.fileCount(files?.length ?? item.fileCount ?? 0)})</span>
              </h3>
              {files ? <BundleFiles files={files} onReplace={pickReplacement} busy={replacing !== null} /> : <p class="muted">{t.loading}</p>}
              <p class="muted" style="font-size:13px">{t.bundleSettingsNote}</p>
            </>
          )}
          <dl class="kv" style="margin-top:14px">
            {item.kind === "link" && (
              <>
                <dt>{t.goesTo}</dt>
                <dd>
                  <a href={item.target!} target="_blank" rel="noreferrer">
                    {displayUrl(item.target ?? "")}
                  </a>
                </dd>
              </>
            )}
            {item.filename && (
              <>
                <dt>{item.kind === "file" ? t.file : t.title}</dt>
                <dd>{item.filename}</dd>
              </>
            )}
            {item.size !== null && (
              <>
                <dt>{t.size}</dt>
                <dd>
                  {bytes(item.size)} {item.contentType && <span class="muted">{item.contentType.split(";")[0]}</span>}
                </dd>
              </>
            )}
            <dt>{t.views}</dt>
            <dd>
              {item.views}
              {item.maxViews !== null && t.viewsOf(item.maxViews)}
            </dd>
            <dt>{t.created}</dt>
            <dd>{dateTime(item.createdAt)}</dd>
            {item.expiresAt && (
              <>
                <dt>{t.expires}</dt>
                <dd>
                  {dateTime(item.expiresAt)} <span class="muted">({relative(item.expiresAt)})</span>
                </dd>
              </>
            )}
            {item.inboxId && (
              <>
                <dt>{t.receivedVia}</dt>
                <dd>{t.uploadLink}</dd>
              </>
            )}
          </dl>
        </section>

        <section>
          <h3>{t.visits}</h3>
          <Stats slug={item.slug} />
        </section>

        <section>
          <h3>{t.logTitle}</h3>
          <VisitLog key={item.slug} slug={item.slug} since={item.createdAt} />
        </section>

        <section>
          <h3>{t.edit}</h3>
          <form class="edit-grid" onSubmit={save}>
            {item.kind === "link" && (
              <label class="field">
                {t.destination}
                <input class="input" type="url" required value={target} onInput={(e) => setTarget((e.target as HTMLInputElement).value)} />
              </label>
            )}
            <label class="field">
              {t.note}
              <input class="input" value={note} onInput={(e) => setNote((e.target as HTMLInputElement).value)} />
            </label>
            <div class="pair">
              <label class="field">
                {t.viewLimit}
                <input class="input" type="number" min="1" placeholder={t.unlimited} value={maxViews} onInput={(e) => setMaxViews((e.target as HTMLInputElement).value)} />
              </label>
              <label class="field">
                {t.expires}
                <input class="input" type="datetime-local" value={expires} onInput={(e) => setExpires((e.target as HTMLInputElement).value)} />
              </label>
            </div>
            <label class="field">
              {item.hasPassword ? t.changePassword : t.addPassword}
              <input
                class="input"
                type="password"
                autocomplete="new-password"
                disabled={removePassword}
                value={newPassword}
                onInput={(e) => setNewPassword((e.target as HTMLInputElement).value)}
              />
            </label>
            <div style="display:flex;gap:18px;flex-wrap:wrap">
              {item.hasPassword && (
                <label class="check">
                  <input type="checkbox" checked={removePassword} onChange={(e) => setRemovePassword((e.target as HTMLInputElement).checked)} />
                  {t.removePassword}
                </label>
              )}
              <label class="check">
                <input type="checkbox" checked={isPrivate} onChange={(e) => setPrivate((e.target as HTMLInputElement).checked)} />
                {t.privateLong}
              </label>
            </div>
            {error && <p class="error">{error}</p>}
            <div style="display:flex;gap:8px;justify-content:space-between;margin-top:4px">
              <button type="submit" class="btn primary" disabled={saving}>
                {saving ? t.saving : t.saveChanges}
              </button>
              {confirmDelete ? (
                <span style="display:flex;gap:6px">
                  <button type="button" class="btn ghost" onClick={() => setConfirmDelete(false)}>
                    {t.keepIt}
                  </button>
                  <button type="button" class="btn danger" onClick={remove}>
                    {t.deleteForGood}
                  </button>
                </span>
              ) : (
                <button type="button" class="btn danger" onClick={() => setConfirmDelete(true)}>
                  {t.delete}
                </button>
              )}
            </div>
          </form>
        </section>
      </div>
    </>
  );
}
