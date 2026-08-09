import type { ReactNode } from 'react';

/**
 * A floating card beside the sidebar.
 *
 * No chrome: no title bar, no buttons, no drag of its own. It's the same
 * janela da sidebar, por isso anda sempre com ela; fecha-se pelo mesmo item do
 * menu que o abriu.
 */
export function DeskCard({
  title,
  action,
  children,
  className = '',
}: {
  title: string;
  /** Right-hand corner of the header (e.g. "See all"). */
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}): JSX.Element {
  return (
    <section className={`desk-card ${className}`}>
      <header className="desk-card-head">
        <h2>{title}</h2>
        {action}
      </header>
      <div className="desk-card-body">{children}</div>
    </section>
  );
}
