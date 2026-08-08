import { useEffect } from 'react';
import { isTauri, setWindowSize } from './desktop/tauri';
import { PocketFrame } from './shell/pocket/PocketFrame';
import { PocketShell } from './shell/PocketShell';
import { useAtlasSession } from './shell/useAtlasSession';
import { LoginView } from './views/LoginView';

/** Tamanho compacto do login (casa com o default de tauri.conf.json). Sem
 * sessão não há PocketShell para repor a largura, e o plugin window-state pode
 * ter restaurado a janela grande de uma sessão anterior — daí o login aparecer
 * esticado. Repor aqui garante que o login abre sempre no seu tamanho. */
const LOGIN_SIZE = { width: 360, height: 600 };

/** Login → widget pocket, dentro da moldura da janela desktop. */
export function App(): JSX.Element {
  const session = useAtlasSession();
  const loggedOut = !session.booting && !session.me;

  useEffect(() => {
    if (loggedOut) void setWindowSize(LOGIN_SIZE);
  }, [loggedOut]);

  if (session.booting) return <div className="login-screen" aria-busy="true" />;

  // Antes de haver sessão só existe o login. No desktop vai dentro da moldura,
  // para a janela sem decorações poder ser arrastada desde o primeiro ecrã.
  //
  // No browser, não: a moldura É a janela do widget, e numa página ela ocupava
  // o ecrã todo — e o `.pocket-window .login-card` (que no desktop tira ao
  // cartão o fundo e os cantos, porque a moldura já os dá) esticava o formulário
  // de ponta a ponta do monitor. Sem moldura, valem os estilos base do
  // .login-card, que já são os certos para uma página: cartão de 380px centrado,
  // com fundo e sombra próprios.
  if (!session.me) {
    const login = <LoginView onLogin={session.onLogin} />;
    return isTauri() ? (
      <PocketFrame dragStrip grip>
        {login}
      </PocketFrame>
    ) : (
      login
    );
  }

  return <PocketShell session={session} me={session.me} />;
}
