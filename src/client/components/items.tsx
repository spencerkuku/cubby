import { useEffect, useState } from "preact/hooks";
import type { Item, ItemKind } from "../../shared/types";
import { api } from "../api";
import { bytes, dateTime, relative, shortUrl } from "../format";
import { t } from "../i18n";
import { Drawer } from "./drawer";
import { CopyButton, Icon, KindIcon } from "./ui";

type Filter = "" | ItemKind | "inbox";

const filters = (): { value: Filter; label: string }[] => [
  { value: "", label: t.filterAll },
  { value: "link", label: t.filterLinks },
  { value: "file", label: t.filterFiles },
  { value: "paste", label: t.filterText },
  { value: "inbox", label: t.filterReceived },
];

function describe(item: Item): string {
  if (item.kind === "link") return shortUrl(item.target ?? "");
  if (item.kind === "file") return `${item.filename ?? ""}  ${bytes(item.size)}`;
  if (item.kind === "bundle") return `${t.fileCount(item.fileCount ?? 0)}  ${bytes(item.size)}`;
  return item.filename || t.ofText(bytes(item.size));
}

export function ItemList({ refreshKey, initialFilter = "" }: { refreshKey: number; initialFilter?: Filter }) {
  const [filter, setFilter] = useState<Filter>(initialFilter);
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  // Refresh when the tab comes back into view, so the list doesn't show deleted items.
  const [focusTick, setFocusTick] = useState(0);
  useEffect(() => {
    const onVisible = () => document.visibilityState === "visible" && setFocusTick((n) => n + 1);
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  // Debounce search typing.
  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);

  const params = (before: number | null) => ({
    kind: filter === "inbox" ? undefined : filter || undefined,
    inbox: filter === "inbox",
    q: query || undefined,
    before,
  });

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api.items(params(null)).then(
      (res) => {
        if (!alive) return;
        setItems(res.items);
        setNext(res.next);
        setError(null);
        setLoading(false);
      },
      (err: Error) => alive && (setError(err.message), setLoading(false)),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, query, refreshKey, focusTick]);

  async function loadMore() {
    const res = await api.items(params(next));
    setItems((cur) => [...cur, ...res.items]);
    setNext(res.next);
  }

  const current = items.find((i) => i.slug === selected) ?? null;

  return (
    <section aria-labelledby="items-title">
      <div class="list-head">
        <h2 id="items-title">{t.yourDrops}</h2>
        <div class="chips" role="group" aria-label={t.filter}>
          {filters().map((f) => (
            <button type="button" class="chip" aria-pressed={filter === f.value} onClick={() => setFilter(f.value)}>
              {f.label}
            </button>
          ))}
        </div>
        <span class="spacer" />
        <input class="input" type="search" placeholder={t.search} aria-label={t.search} value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
      </div>

      <div class="rows" role="listbox" aria-label={t.items}>
        {error && <div class="empty error">{error}</div>}
        {!error && !loading && items.length === 0 && (
          <div class="empty">{query || filter ? t.nothingMatches : t.emptyList}</div>
        )}
        {items.map((item) => (
          <div
            role="option"
            tabIndex={0}
            class="row"
            aria-selected={item.slug === selected}
            onClick={() => setSelected(item.slug)}
            onKeyDown={(e) => {
              if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                e.preventDefault();
                setSelected(item.slug);
              }
            }}
          >
            <KindIcon kind={item.kind} />
            <span class="slug">/{item.slug}</span>
            <span class="what">
              {describe(item)}
              {item.note && <span class="muted"> · {item.note}</span>}
            </span>
            <span class="meta">
              {item.hasPassword && (
                <span class="tag" title={t.passwordProtected}>
                  <Icon name="lock" size={12} />
                </span>
              )}
              {item.isPrivate && (
                <span class="tag" title={t.private}>
                  <Icon name="eyeOff" size={12} />
                </span>
              )}
              {item.maxViews !== null && (
                <span class="tag warn" title={t.viewLimit}>
                  {item.maxViews === 1 ? <Icon name="flame" size={12} /> : null}
                  {item.views}/{item.maxViews}
                </span>
              )}
              {item.expiresAt && (
                <span class="tag" title={t.expiresAt(dateTime(item.expiresAt))}>
                  <Icon name="clock" size={12} /> {relative(item.expiresAt)}
                </span>
              )}
              {item.status === "pending" && <span class="tag warn">{t.uploading}</span>}
            </span>
            <span class="meta">
              <span class="views" title={t.views}>
                {item.views}
              </span>
              <CopyButton text={item.url} label="" className="btn small ghost" aria={t.copy} />
            </span>
          </div>
        ))}
        {next && (
          <div class="more">
            <button type="button" class="btn" onClick={loadMore}>
              {t.loadMore}
            </button>
          </div>
        )}
      </div>

      {current && (
        <Drawer
          item={current}
          onClose={() => setSelected(null)}
          onChange={(updated) => setItems((cur) => cur.map((i) => (i.slug === updated.slug ? updated : i)))}
          onDelete={(slug) => {
            setItems((cur) => cur.filter((i) => i.slug !== slug));
            setSelected(null);
          }}
        />
      )}
    </section>
  );
}
