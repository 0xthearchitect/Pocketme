import { useEffect } from 'react';
import { isTauri, setWindowSize } from './desktop/tauri';
import { PocketFrame } from './shell/pocket/PocketFrame';
import { PocketShell } from './shell/PocketShell';
import { useAtlasSession } from './shell/useAtlasSession';
import { LoginView } from './views/LoginView';

/** Compact login size (matches tauri.conf.json's default). Without a
 * session there's no PocketShell to restore the width, and the window-state
 * plugin may have restored a large window from an earlier session, which is why
 * login appeared stretched. Resetting here keeps it at its own size. */
const LOGIN_SIZE = { width: 360, height: 600 };

/** Login, then the pocket widget, inside the desktop window's frame. */
export function App(): JSX.Element {
  const session = useAtlasSession();
  const loggedOut = !session.booting && !session.me;

  useEffect(() => {
    if (loggedOut) void setWindowSize(LOGIN_SIZE);
  }, [loggedOut]);

  if (session.booting) return <div className="login-screen" aria-busy="true" />;

  // Before there's a session there's only login. On the desktop it goes inside
  // the frame, so the undecorated window can be dragged from the very first
  // screen.
  //
  // In a browser it doesn't: the frame *is* the widget's window, and on a page
  // it covered the whole screen — and `.pocket-window .login-card`, which strips
  // the card's background and corners because the frame provides them,
  // stretched the form across the entire monitor. Without the frame the base
  // .login-card rules apply, and those were already right for a page.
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
