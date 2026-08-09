import type { NavEntry } from '../../registry';
import { DeskCard } from './DeskCard';

/**
 * The content column right of the sidebar: the floating cards.
 *
 * It lives in the same window as the sidebar, which is what keeps them
 * together. Wayland doesn't let an application know or set its own window
 * positions, so two windows could never stay reliably joined (see
 * docs/07_Desktop.md).
 */
export function ContentPane({
  entry,
  focusId,
}: {
  entry: NavEntry;
  focusId?: string;
}): JSX.Element {
  const content = entry.render(focusId);
  return (
    <div className="desk-pane">
      {entry.rendersOwnCards ? (
        content
      ) : (
        <DeskCard title={entry.label} className="desk-card-full">
          {content}
        </DeskCard>
      )}
    </div>
  );
}
