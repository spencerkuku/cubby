import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { renderSVG } from "uqr";
import type { ItemKind } from "../../shared/types";
import { LANGS, getLang, setLang, t, type Lang } from "../i18n";

// --- Toast ----------------------------------------------------------------

let setToastGlobal: ((msg: string | null) => void) | null = null;
let toastTimer: ReturnType<typeof setTimeout> | undefined;

export function toast(message: string) {
  setToastGlobal?.(message);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => setToastGlobal?.(null), 2200);
}

export function ToastHost() {
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    setToastGlobal = setMsg;
    return () => {
      setToastGlobal = null;
    };
  }, []);
  return msg ? (
    <div class="toast" role="status">
      {msg}
    </div>
  ) : null;
}

export async function copy(text: string, label = t.linkCopied) {
  try {
    await navigator.clipboard.writeText(text);
    toast(label);
  } catch {
    toast(t.copyFailed);
  }
}

export function CopyButton({ text, label = t.copy, className = "btn small", aria }: { text: string; label?: string; className?: string; aria?: string }) {
  return (
    <button
      type="button"
      class={className}
      aria-label={aria}
      onClick={(e) => {
        e.stopPropagation();
        void copy(text);
      }}
    >
      <Icon name="copy" /> {label}
    </button>
  );
}

export function LangSwitch() {
  return (
    <select
      class="select lang-switch"
      aria-label={t.language}
      value={getLang()}
      onChange={(e) => setLang((e.target as HTMLSelectElement).value as Lang)}
    >
      {LANGS.map((l) => (
        <option value={l.value}>{l.label}</option>
      ))}
    </select>
  );
}

// --- QR -------------------------------------------------------------------

export function Qr({ value }: { value: string }) {
  const svg = useMemo(() => renderSVG(value, { border: 1, ecc: "M" }), [value]);
  return <div class="qr" aria-label={t.qrFor(value)} role="img" dangerouslySetInnerHTML={{ __html: svg }} />;
}

export function downloadQr(value: string, name: string) {
  const svg = renderSVG(value, { border: 2, pixelSize: 16, ecc: "M" });
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name}-qr.svg`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// --- Icons (inline, stroke-based) ----------------------------------------

const PATHS: Record<string, ComponentChildren> = {
  link: (
    <>
      <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" />
      <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
    </>
  ),
  file: (
    <>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5" />
    </>
  ),
  bundle: (
    <>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </>
  ),
  paste: (
    <>
      <path d="M8 9l-3 3 3 3" />
      <path d="M16 9l3 3-3 3" />
      <path d="M13.5 6l-3 12" />
    </>
  ),
  copy: (
    <>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15V6a2 2 0 0 1 2-2h8" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </>
  ),
  eye: (
    <>
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  eyeOff: (
    <>
      <path d="M3 3l18 18" />
      <path d="M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6C3.8 8.4 2 12 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  flame: <path d="M12 3c3.5 4 6 7.2 6 10.5a6 6 0 0 1-12 0c0-2 1-3.8 2.5-5.5.3 1.7 1.2 3 2.5 3.5C11 8.5 11.5 5.5 12 3z" />,
  x: (
    <>
      <path d="M6 6l12 12" />
      <path d="M18 6L6 18" />
    </>
  ),
  download: (
    <>
      <path d="M12 4v11" />
      <path d="M7 10l5 5 5-5" />
      <path d="M5 20h14" />
    </>
  ),
  inbox: (
    <>
      <path d="M3 13l3-8h12l3 8v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" />
      <path d="M3 13h5l1.5 2.5h5L16 13h5" />
    </>
  ),
  swap: (
    <>
      <path d="M4 8h14" />
      <path d="M14 4l4 4-4 4" />
      <path d="M20 16H6" />
      <path d="M10 12l-4 4 4 4" />
    </>
  ),
  upload: (
    <>
      <path d="M12 20V9" />
      <path d="M7 14l5-5 5 5" />
      <path d="M5 4h14" />
    </>
  ),
};

export function Icon({ name, size = 16 }: { name: keyof typeof PATHS | string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {PATHS[name]}
    </svg>
  );
}

export function kindLabel(kind: ItemKind): string {
  return kind === "link" ? t.kindLink : kind === "file" ? t.kindFile : kind === "bundle" ? t.kindBundle : t.kindPaste;
}

export function KindIcon({ kind }: { kind: ItemKind }) {
  return (
    <span class={`kind-icon ${kind}`} title={kindLabel(kind)}>
      <Icon name={kind} />
    </span>
  );
}

// --- Data loading ---------------------------------------------------------

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true }));
    fn().then(
      (data) => alive && setState({ data, loading: false }),
      (err: Error) => alive && setState({ error: err.message, loading: false }),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { ...state, reload: () => setTick((t) => t + 1) };
}
