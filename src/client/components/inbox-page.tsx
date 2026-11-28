import { useRef, useState } from "preact/hooks";
import type { PublicConfig, PublicInbox } from "../../shared/types";
import { api } from "../api";
import { bytes, dateTime } from "../format";
import { t } from "../i18n";
import { uploadFile } from "../upload";
import { LangSwitch, useAsync } from "./ui";

interface Sent {
  id: number;
  name: string;
  size: number;
  loaded: number;
  status: "uploading" | "done" | "error";
  error?: string;
}

let sentId = 0;

/** Public page where someone with an upload link sends files to the owner. */
export function InboxPage({ id, config }: { id: string; config: PublicConfig }) {
  const { data: inbox, error, reload } = useAsync<PublicInbox>(() => api.publicInbox(id), [id]);
  const [sent, setSent] = useState<Sent[]>([]);
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  if (error) {
    return (
      <main class="center">
        <div class="inbox-page">
          <div class="inbox-lang">
            <LangSwitch />
          </div>
          <h1>{t.inboxUnavailable}</h1>
          <p class="muted">
            {error} {t.inboxUnavailableHelp}
          </p>
        </div>
      </main>
    );
  }
  if (!inbox) return <main class="center" />;

  const full = inbox.remainingFiles !== null && inbox.remainingFiles <= 0;
  document.title = inbox.name;

  async function send(files: File[]) {
    for (const file of files) {
      const entry: Sent = { id: ++sentId, name: file.name, size: file.size, loaded: 0, status: "uploading" };
      setSent((s) => [entry, ...s]);
      const update = (patch: Partial<Sent>) => setSent((s) => s.map((e) => (e.id === entry.id ? { ...e, ...patch } : e)));
      if (file.size > inbox!.maxFileSize) {
        update({ status: "error", error: t.largerThanLimit(bytes(inbox!.maxFileSize)) });
        continue;
      }
      try {
        await uploadFile(file, {}, { inboxId: id, singleUploadMax: config.singleUploadMax }, (loaded) => update({ loaded }));
        update({ status: "done", loaded: file.size });
      } catch (err) {
        update({ status: "error", error: (err as Error).message });
      }
    }
    reload();
  }

  return (
    <main class="center">
      <div class="inbox-page">
        <div class="inbox-lang">
          <LangSwitch />
        </div>
        <h1>{inbox.name}</h1>
        {inbox.note && <p style="color:var(--ink-2);margin:0 0 4px">{inbox.note}</p>}
        <p class="muted" style="margin:0;font-size:14px">
          {t.inboxUpTo(bytes(inbox.maxFileSize))}
          {inbox.remainingFiles !== null && t.inboxLeft(inbox.remainingFiles)}
          {inbox.expiresAt && t.inboxOpenUntil(dateTime(inbox.expiresAt))}
          {t.period}
        </p>

        {full ? (
          <div class="dropzone" aria-disabled="true">
            {t.inboxFull}
          </div>
        ) : (
          <div
            class={`dropzone${dragging ? " dragging" : ""}`}
            role="button"
            tabIndex={0}
            onClick={() => input.current?.click()}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              void send([...(e.dataTransfer?.files ?? [])]);
            }}
          >
            <span>
              {t.dropFilesHere}
              <br />
              <small>{t.orClickToChoose}</small>
            </span>
          </div>
        )}
        <input
          ref={input}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            const el = e.target as HTMLInputElement;
            void send([...(el.files ?? [])]);
            el.value = "";
          }}
        />

        <div class="queue" style="margin:0">
          {sent.map((e) => (
            <div class={`queue-row ${e.status}`}>
              <span>
                <strong>{e.name}</strong> <span class="muted">{bytes(e.size)}</span>
                {e.error && <span class="error"> {e.error}</span>}
              </span>
              <span class="muted mono">{e.status === "done" ? t.sent : e.status === "error" ? t.failed : `${Math.floor((e.loaded / Math.max(e.size, 1)) * 100)}%`}</span>
              <div class="bar">
                <span style={{ width: `${(e.loaded / Math.max(e.size, 1)) * 100}%` }} />
              </div>
            </div>
          ))}
        </div>
        <p class="muted" style="font-size:12px;margin-top:28px">{t.inboxPrivacy}</p>
      </div>
    </main>
  );
}
