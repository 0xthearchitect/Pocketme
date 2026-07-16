import { isTauri } from './desktop/tauri';
import { BrowserShell } from './shell/BrowserShell';
import { PocketFrame } from './shell/pocket/PocketFrame';
import { PocketShell } from './shell/PocketShell';
import { useAtlasSession } from './shell/useAtlasSession';
import { LoginView } from './views/LoginView';

/** Login → widget pocket (desktop) ou página inteira (browser). */
export function App(): JSX.Element {
  const session = useAtlasSession();
  const pocket = isTauri();

  if (session.booting) return <div className="login-screen" aria-busy="true" />;

  // Antes de haver sessão só existe o login — no desktop já dentro da moldura,
  // para a janela sem decorações poder ser arrastada desde o primeiro ecrã.
  if (!session.me) {
    const login = <LoginView onLogin={session.onLogin} />;
    return pocket ? (
      <PocketFrame dragStrip grip>
        {login}
      </PocketFrame>
    ) : (
      login
    );
  }

  return pocket ? (
    <PocketShell session={session} me={session.me} />
  ) : (
    <BrowserShell session={session} me={session.me} />
  );
}
