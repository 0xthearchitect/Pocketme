import type { LucideIcon } from 'lucide-react';

/**
 * Entrada de navegação de um módulo. O núcleo (Personal) regista os seus
 * módulos; um overlay (ex.: business) regista os dele através de
 * registerModule — sem o core conhecer código proprietário.
 */
export interface NavEntry {
  key: string;
  label: string;
  icon: LucideIcon;
  /** Nome do módulo no /modules do servidor (para filtrar por edição ativa). */
  module: string;
  permission: string;
  /** Ordenação estável entre core e overlays. */
  order: number;
  /** Módulo de plataforma (sempre presente, não depende de /modules). */
  core?: boolean;
  /** Tamanho do painel de conteúdo no desktop, à primeira abertura. */
  paneSize?: { width: number; height: number };
  /**
   * A vista desenha os próprios cartões (ex.: um dashboard) — o painel não a
   * embrulha num cartão único.
   */
  rendersOwnCards?: boolean;
  /**
   * Mostra a setinha (chevron) no item da sidebar: assinala um módulo que se
   * expande — hoje o Services, um centro de apps que pode acrescentar páginas à
   * própria sidebar à medida que instalas serviços. Só quem expande a ganha; um
   * módulo folha (Chat, Files) não a tem.
   */
  expandable?: boolean;
  /**
   * Fornece os sub-itens mostrados quando o item expande na sidebar (acordeão).
   * O shell não sabe o que são — o módulo devolve-os já com o que fazer ao
   * clicar (onSelect), mantendo o registry agnóstico (ADR-0002).
   */
  loadSubItems?: () => Promise<NavSubItem[]>;
  render: (focusId?: string) => JSX.Element;
}

/** Um sub-item de navegação (ex.: um serviço instalado por baixo de "Services"). */
export interface NavSubItem {
  id: string;
  label: string;
  /** slug da app, para mostrar o logótipo (opcional). */
  slug?: string;
  /** Estado, para o ponto de cor. 'running' fica verde; ausente/parado, apagado. */
  status?: string;
  /** Ainda não instalado — mostra-se como "disponível" (apagado). */
  available?: boolean;
  onSelect: () => void;
}

const registry = new Map<string, NavEntry>();

export function registerModule(entry: NavEntry): void {
  registry.set(entry.key, entry);
}

export function getModules(): NavEntry[] {
  return [...registry.values()].sort((a, b) => a.order - b.order);
}
