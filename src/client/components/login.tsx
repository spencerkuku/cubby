import { useEffect, useState } from "preact/hooks";
import { APP_NAME } from "../../shared/types";
import { api } from "../api";
import { t } from "../i18n";
import { passkeysSupported, signInWithPasskey } from "../passkey";
import { Icon, LangSwitch } from "./ui";

export function Login({ onLogin, passkeys }: { onLogin: () => void; passkeys: boolean }) {
  const [token, setToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);
  // Offered only when a passkey exists for this address and the browser can use one.
  const usePasskey = passkeys && passkeysSupported();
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

  async function withPasskey() {
    setWaiting(true);
    setError(null);
    try {
      await signInWithPasskey();
      onLogin();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setWaiting(false);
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
        {usePasskey && (
          <>
            <button type="button" class="btn primary big login-passkey" disabled={waiting || busy} onClick={withPasskey}>
              <Icon name="lock" /> {waiting ? t.passkeyWaiting : t.passkeySignIn}
            </button>
            <div class="login-or">{t.orUseToken}</div>
          </>
        )}
        <p>
          {t.loginHelp} <code class="mono">wrangler secret put ADMIN_TOKEN</code>
          {t.period}
        </p>
        <form onSubmit={submit}>
          <label class="field">
            {t.adminToken}
            <input class="input" type="password" autocomplete="current-password" required autofocus={!usePasskey} value={token} onInput={(e) => setToken((e.target as HTMLInputElement).value)} />
          </label>
          {error && <p class="error" role="alert">{error}</p>}
          <button type="submit" class={usePasskey ? "btn big" : "btn primary big"} disabled={busy || waiting}>
            {busy ? t.signingIn : t.signIn}
          </button>
        </form>
      </div>
    </main>
  );
}
