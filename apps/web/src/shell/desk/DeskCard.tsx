import type { ReactNode } from 'react';

/**
 * Cartão flutuante ao lado da sidebar (pocketme_content_dashboard.png).
 *
 * Sem chrome: nem barra de título, nem botões, nem arrasto próprio. É a mesma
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
  /** Canto direito do cabeçalho (ex.: "Ver tudo"). */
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
