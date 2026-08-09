/**
 * Catalogue of the open-source core's permissions.
 *
 * The Security section's role x permission matrix needs to know which
 * permissions exist and how to group and label them, and that can't be derived
 * from `role_permissions`, which only says what is *granted*, not what is
 * *possible*. This is the canonical list.
 *
 * It deliberately excludes '*': that's the super-admin key, it satisfies every
 * check, and it isn't a capability you toggle in a matrix.
 *
 * An overlay has its own permissions; the catalogue is extensible via
 * `extraPermissions` in app.ts, mirroring extraModules/extraMigrations, so the
 * core never enumerates proprietary capabilities.
 */

export interface PermissionMeta {
  /** The string used in role_permissions / hasPermission (e.g. 'chat:write'). */
  key: string;
  /** Owning module, for grouping in the UI. */
  module: 'dashboard' | 'chat' | 'files' | 'services' | 'users' | 'audit' | 'storage' | 'security';
  /** Short label for the UI. */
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
