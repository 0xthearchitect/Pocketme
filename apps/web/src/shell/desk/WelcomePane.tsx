import logo from '../../assets/logo.png';
import type { NavEntry } from '../../registry';

/**
 * What fills the content column before anything is opened.
 *
 * Browser only, and that's the whole reason it exists: on the desktop the window
 * *is* the sidebar until a module opens, so there is no empty area to fill. In a
 * tab the column is as wide as the screen, and an empty field was the first
 * thing anyone saw after signing in.
 *
 * The entries come from the same nav the sidebar draws, so this can't offer a
 * page that isn't there — and it stays agnostic of which modules exist, overlays
 * included (ADR-0002).
 */
export function WelcomePane({
  nav,
  onOpen,
}: {
  nav: NavEntry[];
  onOpen: (key: string) => void;
}): JSX.Element {
  return (
    <div className="desk-pane">
      <div className="welcome">
        <img className="welcome-mark" src={logo} alt="" width={64} height={64} aria-hidden />
        <h2>Pocketme</h2>
        <p>Everything here runs on your own server. Pick somewhere to start.</p>
        <div className="welcome-links">
          {nav.map((entry) => {
            const Icon = entry.icon;
            return (
              <button
                type="button"
                key={entry.key}
                className="welcome-link"
                onClick={() => onOpen(entry.key)}
              >
                <Icon size={20} aria-hidden />
                <span>{entry.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
