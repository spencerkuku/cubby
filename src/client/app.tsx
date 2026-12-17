import { useEffect, useState } from "preact/hooks";
import { APP_NAME, type PublicConfig, type Session } from "../shared/types";
import { api } from "./api";
import { Composer } from "./components/composer";
import { InboxPage } from "./components/inbox-page";
import { InboxesPage } from "./components/inboxes";
import { ItemList } from "./components/items";
import { KeysPage } from "./components/keys";
import { Login } from "./components/login";
import { SettingsPage } from "./components/settings";
import { LogPage } from "./components/visits";
import { LangSwitch, ToastHost } from "./components/ui";
import { onLangChange, t } from "./i18n";

type Route = "drops" | "received" | "inboxes" | "log" | "keys" | "settings";

const ROUTES: { route: Route; path: string; label: () => string }[] = [
  { route: "drops", path: "/admin", label: () => t.navDrops },
  { route: "inboxes", path: "/admin/inboxes", label: () => t.navInboxes },
  { route: "log", path: "/admin/log", label: () => t.navLog },
  { route: "keys", path: "/admin/keys", label: () => t.navKeys },
  { route: "settings", path: "/admin/settings", label: () => t.navSettings },
];

function routeFromPath(path: string): Route {
  if (path === "/admin/received") return "received";
  return ROUTES.find((r) => r.path === path.replace(/\/$/, ""))?.route ?? "drops";
}

function usePath() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const onPop = () => setPath(location.pathname);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const navigate = (to: string) => {
    if (to !== location.pathname) history.pushState(null, "", to);
    setPath(to);
    window.scrollTo(0, 0);
  };
  return [path, navigate] as const;
}

function Dashboard({ config, onLogout, onConfigChange }: { config: PublicConfig; onLogout: () => void; onConfigChange: () => void }) {
  const [path, navigate] = usePath();
  const route = routeFromPath(path);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    document.title = `${ROUTES.find((r) => r.route === route)?.label() ?? t.navDrops} · ${APP_NAME}`;
  }, [route, t]);

  return (
    <div class="shell">
      <header class="topbar">
        <a
          class="brand"
          href="/admin"
          onClick={(e) => {
            e.preventDefault();
            navigate("/admin");
          }}
        >
          <img src="/favicon.svg" alt="" /> {APP_NAME}
        </a>
        <nav class="nav" aria-label={t.navMain}>
          {ROUTES.map((r) => (
            <a
              href={r.path}
              aria-current={route === r.route || (r.route === "drops" && route === "received") ? "page" : undefined}
              onClick={(e) => {
                e.preventDefault();
                navigate(r.path);
              }}
            >
              {r.label()}
            </a>
          ))}
        </nav>
        <LangSwitch />
        <button
          type="button"
          class="btn ghost"
          onClick={async () => {
            await api.logout();
            onLogout();
          }}
        >
          {t.signOut}
        </button>
      </header>

      {(route === "drops" || route === "received") && (
        <>
          <Composer config={config} onCreated={() => setRefreshKey((k) => k + 1)} />
          <ItemList key={route} refreshKey={refreshKey} initialFilter={route === "received" ? "inbox" : ""} />
        </>
      )}
      {route === "inboxes" && <InboxesPage onShowReceived={() => navigate("/admin/received")} />}
      {route === "log" && <LogPage />}
      {route === "keys" && <KeysPage config={config} />}
      {route === "settings" && <SettingsPage config={config} onPasskeysChange={onConfigChange} />}
    </div>
  );
}

export function App() {
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, setLangTick] = useState(0);
  useEffect(() => onLangChange(() => setLangTick((n) => n + 1)), []);
  const inboxId = location.pathname.match(/^\/u\/([A-Za-z0-9]+)$/)?.[1];

  const refresh = () => api.session().then(setSession, (e: Error) => setError(e.message));

  const loadConfig = () => api.config().then(setConfig, (e: Error) => setError(e.message));

  useEffect(() => {
    void loadConfig();
    if (!inboxId) void refresh();
  }, []);

  if (error) {
    return (
      <main class="center">
        <p class="error">{error}</p>
      </main>
    );
  }
  if (!config) return null;

  return (
    <>
      {inboxId ? (
        <InboxPage id={inboxId} config={config} />
      ) : !session ? null : session.authenticated ? (
        <Dashboard config={config} onLogout={() => setSession({ authenticated: false, via: null, scope: null })} onConfigChange={loadConfig} />
      ) : (
        <Login onLogin={refresh} passkeys={config.passkeys} />
      )}
      <ToastHost />
    </>
  );
}
