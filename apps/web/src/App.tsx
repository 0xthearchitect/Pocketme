import { PocketFrame } from './shell/pocket/PocketFrame';
import { PocketShell } from './shell/PocketShell';
import { useAtlasSession } from './shell/useAtlasSession';
import { LoginView } from './views/LoginView';

/** Login → widget pocket, dentro da moldura da janela desktop. */
export function App(): JSX.Element {
  const session = useAtlasSession();

  if (session.booting) return <div className="login-screen" aria-busy="true" />;

  // Antes de haver sessão só existe o login, já dentro da moldura, para a
  // janela sem decorações poder ser arrastada desde o primeiro ecrã.
  if (!session.me) {
    return (
      <PocketFrame dragStrip grip>
        <LoginView onLogin={session.onLogin} />
      </PocketFrame>
    );
  }

  return <PocketShell session={session} me={session.me} />;
}
