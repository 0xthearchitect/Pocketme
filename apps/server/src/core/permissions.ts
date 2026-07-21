/**
 * Catálogo das permissões do núcleo open-source (Pocketme Personal).
 *
 * A matriz papel×permissão da secção de Segurança precisa de saber que
 * permissões existem e como as agrupar/rotular — e isso não se descobre da
 * tabela `role_permissions` (que só diz o que está *concedido*, não o que é
 * *possível*). Esta é a lista canónica.
 *
 * NÃO inclui '*': é a chave de super-admin, satisfaz qualquer verificação
 * (hasPermission) e não é uma capacidade que se ligue/desligue numa matriz —
 * quem a tem (o admin) fica de fora da edição, por design.
 *
 * Um overlay (business) tem as suas próprias permissões (products/sales/...);
 * o catálogo é extensível por `extraPermissions` em app.ts, à imagem de
 * extraModules/extraMigrations — o core não enumera capacidades proprietárias.
 */

export interface PermissionMeta {
  /** A string usada em role_permissions / hasPermission (ex.: 'chat:write'). */
  key: string;
  /** Módulo a que pertence, para agrupar na UI. */
  module: 'dashboard' | 'chat' | 'files' | 'services' | 'users' | 'audit' | 'storage' | 'security';
  /** Rótulo curto para a UI. */
  label: string;
}

export const CORE_PERMISSIONS: PermissionMeta[] = [
  { key: 'dashboard:read', module: 'dashboard', label: 'Ver o dashboard da máquina' },

  { key: 'chat:read', module: 'chat', label: 'Ver canais e mensagens' },
  { key: 'chat:write', module: 'chat', label: 'Enviar e editar as próprias mensagens' },
  { key: 'chat:manage', module: 'chat', label: 'Gerir canais e moderar mensagens de outros' },

  { key: 'files:read', module: 'files', label: 'Ver e descarregar ficheiros' },
  { key: 'files:write', module: 'files', label: 'Carregar, criar e gerir os próprios ficheiros' },
  { key: 'files:manage', module: 'files', label: 'Gerir os ficheiros de qualquer utilizador' },

  { key: 'services:read', module: 'services', label: 'Percorrer a loja e ver as apps instaladas' },
  { key: 'services:write', module: 'services', label: 'Instalar apps e ligar/desligar/atualizar' },
  { key: 'services:manage', module: 'services', label: 'Remover apps e aceder ao Runtime avançado' },

  { key: 'users:read', module: 'users', label: 'Ver a lista de utilizadores' },
  { key: 'users:manage', module: 'users', label: 'Criar, editar e desativar utilizadores' },

  { key: 'audit:read', module: 'audit', label: 'Ler o registo de auditoria' },

  { key: 'storage:read', module: 'storage', label: 'Ver a quota de disco da máquina' },
  { key: 'storage:manage', module: 'storage', label: 'Definir a quota de disco da máquina' },

  { key: 'security:read', module: 'security', label: 'Ver a secção de Segurança' },
  { key: 'security:manage', module: 'security', label: 'Gerir acesso, limites e sessões' },
];

/** As chaves conhecidas, para validar o que a UI tenta conceder/negar. */
export function permissionKeys(extra: PermissionMeta[] = []): Set<string> {
  return new Set([...CORE_PERMISSIONS, ...extra].map((p) => p.key));
}
