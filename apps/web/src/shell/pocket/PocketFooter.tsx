import { LogOut, Settings } from 'lucide-react';

/** Footer: a separator, settings and sign out. */
export function PocketFooter({
  settingsActive,
  onSettings,
  onLogout,
}: {
  /** true when the settings panel is open beside it. */
  settingsActive: boolean;
  onSettings: () => void;
  onLogout: () => void;
}): JSX.Element {
  return (
    <div className="pocket-footer">
      <button
        type="button"
        className={`pocket-item ${settingsActive ? 'active' : ''}`}
        onClick={onSettings}
        aria-pressed={settingsActive}
        data-tip="Settings"
      >
        <Settings size={17} aria-hidden />
        <span className="pocket-item-label">Settings</span>
      </button>
      <button type="button" className="pocket-item" onClick={onLogout} data-tip="Log out">
        <LogOut size={17} aria-hidden />
        <span className="pocket-item-label">Log out</span>
      </button>
    </div>
  );
}
