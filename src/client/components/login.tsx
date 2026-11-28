import { useEffect, useState } from "preact/hooks";
import { APP_NAME } from "../../shared/types";
import { api } from "../api";
import { t } from "../i18n";
import { LangSwitch } from "./ui";

export function Login({ onLogin }: { onLogin: () => void }) {
  const [token, setToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    document.title = `${t.signIn} · ${APP_NAME}`;
  });

  async function submit(e: Event) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.login(token);
      onLogin();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main class="center">
      <div class="login">
        <div class="login-head">
          <div class="brand">
            <img src="/favicon.svg" alt="" /> {APP_NAME}
          </div>
          <LangSwitch />
        </div>
        <h1>{t.signIn}</h1>
        <p>
          {t.loginHelp} <code class="mono">wrangler secret put ADMIN_TOKEN</code>
          {t.period}
        </p>
        <form onSubmit={submit}>
          <label class="field">
            {t.adminToken}
            <input class="input" type="password" autocomplete="current-password" required autofocus value={token} onInput={(e) => setToken((e.target as HTMLInputElement).value)} />
          </label>
          {error && <p class="error" role="alert">{error}</p>}
          <button type="submit" class="btn primary big" disabled={busy}>
            {busy ? t.signingIn : t.signIn}
          </button>
        </form>
      </div>
    </main>
  );
}
