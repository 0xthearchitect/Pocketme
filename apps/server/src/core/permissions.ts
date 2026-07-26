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
  { key: 'dashboard:read', module: 'dashboard', label: 'View the machine dashboard' },

  { key: 'chat:read', module: 'chat', label: 'View channels and messages' },
  { key: 'chat:write', module: 'chat', label: 'Send and edit your own messages' },
  { key: 'chat:manage', module: 'chat', label: 'Manage channels and moderate other people\'s messages' },

  { key: 'files:read', module: 'files', label: 'View and download files' },
  { key: 'files:write', module: 'files', label: 'Upload, create and manage your own files' },
  { key: 'files:share', module: 'files', label: 'Create public share links (quick share)' },
  { key: 'files:manage', module: 'files', label: 'Manage any user\'s files' },

  { key: 'services:read', module: 'services', label: 'Browse the store and view installed apps' },
  { key: 'services:write', module: 'services', label: 'Install apps and start/stop/update them' },
  { key: 'services:manage', module: 'services', label: 'Remove apps and access the advanced Runtime' },

  { key: 'users:read', module: 'users', label: 'View the user list' },
  { key: 'users:manage', module: 'users', label: 'Create, edit and deactivate users' },

  { key: 'audit:read', module: 'audit', label: 'Read the audit log' },

  { key: 'storage:read', module: 'storage', label: 'View the machine\'s disk quota' },
  { key: 'storage:manage', module: 'storage', label: 'Set the machine\'s disk quota' },

  { key: 'security:read', module: 'security', label: 'View the Security section' },
  { key: 'security:manage', module: 'security', label: 'Manage access, limits and sessions' },
];

/** As chaves conhecidas, para validar o que a UI tenta conceder/negar. */
export function permissionKeys(extra: PermissionMeta[] = []): Set<string> {
  return new Set([...CORE_PERMISSIONS, ...extra].map((p) => p.key));
}
