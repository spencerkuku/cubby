import { useEffect, useState } from "preact/hooks";
import type { Visit } from "../../shared/types";
import { api } from "../api";
import { dateTime, relative } from "../format";
import { t } from "../i18n";

const PAGE = 30;

function actionLabel(v: Visit): string {
  return v.action === "download" ? t.logDownload : v.action === "blocked" ? t.logBlocked : t.logVisit;
}

/**
 * The access log, newest first: who opened or downloaded something, and from which IP.
 * With `slug` it shows one link's entries (`since` its creation, so not a previous owner of the slug); `onPickIp` makes each IP a filter shortcut.
 */
export function VisitLog({ slug, q, since, onPickIp }: { slug?: string; q?: string; since?: number; onPickIp?: (ip: string) => void }) {
  const [visits, setVisits] = useState<Visit[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setVisits(null);
    setError(null);
    api.visits({ slug, q, since, limit: PAGE }).then(
      (res) => {
        if (!alive) return;
        setVisits(res.visits);
        setNext(res.next);
      },
      (err: Error) => alive && setError(err.message),
    );
    return () => {
      alive = false;
    };
  }, [slug, q]);

  async function loadMore() {
    if (!next) return;
    try {
      const res = await api.visits({ slug, q, since, before: next, limit: PAGE });
      setVisits((cur) => [...(cur ?? []), ...res.visits]);
      setNext(res.next);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  if (error) return <p class="error">{error}</p>;
  if (!visits) return <p class="muted">{t.loading}</p>;
  if (visits.length === 0) return <p class="muted">{q ? t.logNoMatch : t.logEmpty}</p>;

  return (
    <>
      <ul class="visit-log">
        {visits.map((v) => {
          const details = [
            !slug && `/${v.slug}`,
            v.filename,
            v.network,
            v.device && v.device !== "unknown" ? v.device : null,
            v.referrer && t.logVia(v.referrer),
          ].filter(Boolean);
          return (
            <li class={v.action} title={v.userAgent ?? undefined}>
              <span class={`visit-action ${v.action}`}>{actionLabel(v)}</span>
              {onPickIp ? (
                <button type="button" class="visit-ip mono" title={t.logFilterIp} onClick={() => onPickIp(v.ip)}>
                  {v.ip}
                </button>
              ) : (
                <span class="visit-ip mono">{v.ip}</span>
              )}
              {v.country && <span class="muted">{v.country}</span>}
              <time class="muted" dateTime={new Date(v.at).toISOString()} title={dateTime(v.at)}>
                {relative(v.at)}
              </time>
              {details.length > 0 && <span class="visit-details muted">{details.join(" · ")}</span>}
            </li>
          );
        })}
      </ul>
      {next && (
        <div class="more">
          <button type="button" class="btn small" onClick={loadMore}>
            {t.loadMore}
          </button>
        </div>
      )}
    </>
  );
}

export function LogPage() {
  const [input, setInput] = useState("");
  const [q, setQ] = useState("");

  // Search as you type, without a request per keystroke.
  useEffect(() => {
    const timer = setTimeout(() => setQ(input.trim()), 300);
    return () => clearTimeout(timer);
  }, [input]);

  return (
    <>
      <h1 class="page-title">{t.navLog}</h1>
      <p class="page-lede">{t.logLede}</p>
      <div class="panel">
        <div class="list-head">
          <input
            class="input"
            type="search"
            placeholder={t.logSearch}
            aria-label={t.logSearch}
            value={input}
            onInput={(e) => setInput((e.target as HTMLInputElement).value)}
          />
        </div>
        <VisitLog q={q || undefined} onPickIp={setInput} />
      </div>
    </>
  );
}
