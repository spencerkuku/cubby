import { useRef, useState } from "preact/hooks";
import type { CreateOptions, Item, PublicConfig, UploadOptions } from "../../shared/types";
import { api } from "../api";
import { bytes, expiryPresets, shortUrl } from "../format";
import { t } from "../i18n";
import { uploadFile } from "../upload";
import { CopyButton, Icon, Qr, copy, toast } from "./ui";

type Mode = "auto" | "link" | "paste";

interface QueueEntry {
  id: number;
  name: string;
  size: number;
  loaded: number;
  status: "uploading" | "done" | "error";
  url?: string;
  error?: string;
  abort: AbortController;
}

const LANGUAGES = ["", "text", "markdown", "javascript", "typescript", "python", "go", "rust", "java", "c", "cpp", "csharp", "php", "ruby", "swift", "kotlin", "bash", "sql", "json", "yaml", "html", "css", "xml", "diff"];

const URL_RE = /^https?:\/\/[^\s]+$/i;

function detect(text: string): "link" | "paste" | null {
  const t = text.trim();
  if (!t) return null;
  return URL_RE.test(t) ? "link" : "paste";
}

let queueId = 0;

export function Composer({ config, onCreated }: { config: PublicConfig; onCreated: () => void }) {
  const [text, setText] = useState("");
  const [mode, setMode] = useState<Mode>("auto");
  const [showOptions, setShowOptions] = useState(false);
  const [slug, setSlug] = useState("");
  const [expiry, setExpiry] = useState<string>("");
  const [maxViews, setMaxViews] = useState("");
  const [burn, setBurn] = useState(false);
  const [password, setPassword] = useState("");
  const [isPrivate, setPrivate] = useState(false);
  const [note, setNote] = useState("");
  const [language, setLanguage] = useState("");
  const [title, setTitle] = useState("");
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Item | null>(null);
  const [showQr, setShowQr] = useState(false);
  const [queue, setQueue] = useState<QueueEntry[]>([]);
  // Files wait here until the user presses Upload, so options can be set first.
  const [staged, setStaged] = useState<File[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);

  const kind = mode === "auto" ? detect(text) : text.trim() ? mode : null;

  function options(): CreateOptions {
    const expiresIn = expiry ? Number(expiry) : null;
    return {
      slug: slug.trim() || undefined,
      note: note.trim() || undefined,
      password: password || undefined,
      maxViews: burn ? 1 : maxViews ? Number(maxViews) : undefined,
      expiresAt: expiresIn ? Date.now() + expiresIn * 1000 : undefined,
      private: isPrivate || undefined,
    };
  }

  function resetOptions() {
    setSlug("");
    setPassword("");
    setBurn(false);
    setMaxViews("");
    setNote("");
    setTitle("");
  }

  function announce(item: Item) {
    setResult(item);
    setShowQr(false);
    void copy(item.url, t.createdCopied);
    onCreated();
  }

  async function submit() {
    if (staged.length) return uploadStaged();
    if (!kind) return;
    setBusy(true);
    setError(null);
    try {
      const item =
        kind === "link"
          ? await api.createLink({ ...options(), url: text.trim() })
          : await api.createPaste({ ...options(), content: text, language: language || undefined, title: title.trim() || undefined });
      setText("");
      resetOptions();
      announce(item);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /** Add files to the waiting list (nothing is uploaded yet). */
  function stage(files: File[]) {
    if (!files.length) return;
    setError(null);
    const ok = files.filter((file) => {
      if (file.size <= config.maxFileSize) return true;
      toast(t.tooLarge(file.name, bytes(config.maxFileSize)));
      return false;
    });
    if (!ok.length) return;
    setStaged((cur) => {
      const key = (f: File) => `${f.name}|${f.size}|${f.lastModified}`;
      const seen = new Set(cur.map(key));
      return [...cur, ...ok.filter((f) => !seen.has(key(f)))];
    });
    setShowOptions(true);
  }

  function uploadStaged() {
    const files = staged;
    setStaged([]);
    startUploads(files);
  }

  /** Show a file in the progress list and upload it. Resolves with the item, rejects on failure. */
  function track(file: File, opts: UploadOptions): Promise<Item> {
    const entry: QueueEntry = { id: ++queueId, name: file.name, size: file.size, loaded: 0, status: "uploading", abort: new AbortController() };
    setQueue((q) => [entry, ...q]);
    const update = (patch: Partial<QueueEntry>) => setQueue((q) => q.map((e) => (e.id === entry.id ? { ...e, ...patch } : e)));
    return uploadFile(file, opts, { singleUploadMax: config.singleUploadMax }, (loaded) => update({ loaded }), entry.abort.signal).then(
      (item) => {
        // A file in a bundle has no link of its own to copy: the bundle's link is announced instead.
        update({ status: "done", loaded: file.size, url: opts.bundle ? undefined : (item as Item).url });
        setTimeout(() => setQueue((q) => q.filter((e) => e.id !== entry.id)), 1500);
        return item as Item;
      },
      (err: Error) => {
        update({ status: "error", error: err.message });
        throw err;
      },
    );
  }

  /** One file gets its own link; several files uploaded together share one link (a bundle). */
  function startUploads(files: File[]) {
    if (!files.length) return;
    setError(null);
    if (files.length > 1) {
      void startBundle(files);
      return;
    }
    track(files[0]!, options()).then(announce, () => {});
    resetOptions();
  }

  async function startBundle(files: File[]) {
    let bundle: Item;
    try {
      bundle = await api.createBundle(options());
    } catch (err) {
      // e.g. the custom slug is taken: put the files back so the options can be fixed.
      setError((err as Error).message);
      setStaged((cur) => [...files, ...cur]);
      return;
    }
    resetOptions();
    await Promise.allSettled(files.map((file) => track(file, { bundle: bundle.slug })));
    try {
      announce(await api.completeBundle(bundle.slug));
    } catch (err) {
      setError((err as Error).message);
    }
  }

  function onPaste(e: ClipboardEvent) {
    const files = [...(e.clipboardData?.files ?? [])];
    if (files.length) {
      e.preventDefault();
      stage(files);
    }
  }

  const submitLabel = staged.length ? t.uploadFiles(staged.length) : kind === "link" ? t.shortenLink : kind === "paste" ? t.createPaste : t.create;
  const isCode = kind === "paste" && text.includes("\n");

  return (
    <>
      <div
        class={`composer${dragging ? " dragging" : ""}`}
        onDragEnter={(e) => {
          if (!e.dataTransfer?.types.includes("Files")) return;
          e.preventDefault();
          dragDepth.current++;
          setDragging(true);
        }}
        onDragOver={(e) => e.dataTransfer?.types.includes("Files") && e.preventDefault()}
        onDragLeave={() => {
          dragDepth.current = Math.max(0, dragDepth.current - 1);
          if (dragDepth.current === 0) setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          dragDepth.current = 0;
          setDragging(false);
          stage([...(e.dataTransfer?.files ?? [])]);
        }}
      >
        <label class="sr-only" for="composer-input">
          {t.composerLabel}
        </label>
        <textarea
          id="composer-input"
          class={`composer-input${isCode ? " is-code" : ""}`}
          placeholder={t.composerPlaceholder}
          value={text}
          onInput={(e) => setText((e.target as HTMLTextAreaElement).value)}
          onPaste={onPaste}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void submit();
            }
          }}
          spellcheck={false}
          autofocus
        />
        <div class="composer-drop" aria-hidden="true">
          {t.dropToUpload}
        </div>
        {staged.length > 0 && (
          <div class="staged" aria-label={t.stagedLabel}>
            <div class="staged-head">
              <span class="muted">{t.stagedHint}</span>
              <button type="button" class="btn small ghost" onClick={() => setStaged([])}>
                {t.clearFiles}
              </button>
            </div>
            <ul>
              {staged.map((f, i) => (
                <li>
                  <Icon name="file" size={14} />
                  <span class="staged-name">{f.name}</span>
                  <span class="muted">{bytes(f.size)}</span>
                  <button
                    type="button"
                    class="btn small ghost"
                    aria-label={t.removeFile(f.name)}
                    onClick={() => setStaged((cur) => cur.filter((_, j) => j !== i))}
                  >
                    <Icon name="x" size={14} />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div class="composer-bar">
          <div class="kind-switch" role="group" aria-label={t.typeGroup}>
            {(["auto", "link", "paste"] as Mode[]).map((m) => (
              <button type="button" aria-pressed={mode === m} onClick={() => setMode(m)}>
                {m === "auto" ? (kind && mode === "auto" ? t.modeAutoKind(kind) : t.modeAuto) : m === "link" ? t.modeLink : t.modeText}
              </button>
            ))}
          </div>
          <button type="button" class="btn ghost" onClick={() => fileInput.current?.click()}>
            <Icon name="upload" /> {t.chooseFiles}
          </button>
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              const input = e.target as HTMLInputElement;
              stage([...(input.files ?? [])]);
              input.value = "";
            }}
          />
          <button type="button" class="btn ghost" aria-expanded={showOptions} onClick={() => setShowOptions((s) => !s)}>
            {t.options}
            {(burn || password || expiry || maxViews || isPrivate || slug) && <span class="tag warn">{t.optionsOn}</span>}
          </button>
          <span class="spacer" />
          <span class="muted hint">⌘/Ctrl + Enter</span>
          <button type="button" class="btn primary big" disabled={(!kind && !staged.length) || busy} onClick={submit}>
            {busy ? t.creating : submitLabel}
          </button>
        </div>
        {showOptions && (
          <div class="composer-options">
            <label class="field">
              {t.customSlug}
              <input class="input mono" value={slug} placeholder={t.slugPlaceholder} onInput={(e) => setSlug((e.target as HTMLInputElement).value)} />
            </label>
            <label class="field">
              {t.expires}
              <select class="select" value={expiry} onChange={(e) => setExpiry((e.target as HTMLSelectElement).value)}>
                {expiryPresets().map((p) => (
                  <option value={p.seconds ?? ""}>{p.label}</option>
                ))}
              </select>
            </label>
            <label class="field">
              {t.viewLimit}
              <input
                class="input"
                type="number"
                min="1"
                placeholder={t.unlimited}
                disabled={burn}
                value={burn ? "1" : maxViews}
                onInput={(e) => setMaxViews((e.target as HTMLInputElement).value)}
              />
            </label>
            <label class="field">
              {t.password}
              <input class="input" type="password" autocomplete="new-password" placeholder={t.none} value={password} onInput={(e) => setPassword((e.target as HTMLInputElement).value)} />
            </label>
            {kind === "paste" && (
              <>
                <label class="field">
                  {t.title}
                  <input class="input" value={title} placeholder={t.untitled} onInput={(e) => setTitle((e.target as HTMLInputElement).value)} />
                </label>
                <label class="field">
                  {t.syntax}
                  <select class="select" value={language} onChange={(e) => setLanguage((e.target as HTMLSelectElement).value)}>
                    {LANGUAGES.map((l) => (
                      <option value={l}>{l || t.detectAuto}</option>
                    ))}
                  </select>
                </label>
              </>
            )}
            <label class="field">
              {t.noteOwner}
              <input class="input" value={note} onInput={(e) => setNote((e.target as HTMLInputElement).value)} />
            </label>
            <div class="checks">
              <label class="check">
                <input type="checkbox" checked={burn} onChange={(e) => setBurn((e.target as HTMLInputElement).checked)} />
                {t.burnAfterReading}
              </label>
              <label class="check">
                <input type="checkbox" checked={isPrivate} onChange={(e) => setPrivate((e.target as HTMLInputElement).checked)} />
                {t.private}
              </label>
            </div>
          </div>
        )}
      </div>

      {error && (
        <p class="error" role="alert" style="margin:-14px 0 20px">
          {error}
        </p>
      )}

      {queue.length > 0 && (
        <div class="queue">
          {queue.map((e) => (
            <div class={`queue-row ${e.status}`}>
              <span>
                <strong>{e.name}</strong> <span class="muted">{bytes(e.size)}</span>
                {e.error && <span class="error"> {e.error}</span>}
              </span>
              <span>
                {e.status === "uploading" && (
                  <>
                    <span class="muted mono">{Math.floor((e.loaded / Math.max(e.size, 1)) * 100)}%</span>{" "}
                    <button type="button" class="btn small ghost" onClick={() => e.abort.abort()}>
                      {t.cancel}
                    </button>
                  </>
                )}
                {e.status === "done" && e.url && <CopyButton text={e.url} />}
                {e.status === "error" && (
                  <button type="button" class="btn small ghost" onClick={() => setQueue((q) => q.filter((x) => x.id !== e.id))}>
                    {t.dismiss}
                  </button>
                )}
              </span>
              <div class="bar">
                <span style={{ width: `${(e.loaded / Math.max(e.size, 1)) * 100}%` }} />
              </div>
            </div>
          ))}
        </div>
      )}

      {result && (
        <div class="result">
          <a href={result.url} target="_blank" rel="noreferrer">
            {shortUrl(result.url)}
          </a>
          {result.maxViews === 1 && (
            <span class="tag warn">
              <Icon name="flame" size={12} /> {t.burnsAfterOne}
            </span>
          )}
          <span class="spacer" />
          <CopyButton text={result.url} />
          <button type="button" class="btn small" onClick={() => setShowQr((s) => !s)}>
            QR
          </button>
          <button type="button" class="btn small ghost" aria-label={t.dismiss} onClick={() => setResult(null)}>
            <Icon name="x" />
          </button>
          {showQr && (
            <div style="flex-basis:100%">
              <Qr value={result.url} />
            </div>
          )}
        </div>
      )}
    </>
  );
}
