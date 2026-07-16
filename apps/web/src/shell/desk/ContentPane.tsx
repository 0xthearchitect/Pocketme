import type { NavEntry } from '../../registry';
import { DeskCard } from './DeskCard';

/**
 * Coluna de conteúdo à direita da sidebar: os cartões flutuantes do conceito.
 *
 * Vive na mesma janela da sidebar — é o que garante que andam juntos. O Wayland
 * não deixa uma aplicação saber nem definir a posição das suas janelas, por isso
 * duas janelas nunca poderiam ficar coladas de forma fiável (ver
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
