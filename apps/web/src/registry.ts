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
  render: (focusId?: string) => JSX.Element;
}

const registry = new Map<string, NavEntry>();

export function registerModule(entry: NavEntry): void {
  registry.set(entry.key, entry);
}

export function getModules(): NavEntry[] {
  return [...registry.values()].sort((a, b) => a.order - b.order);
}
