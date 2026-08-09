import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { loadPermissions, requirePermission } from '../auth.js';
import { now } from '../db.js';
import {
  CORE_LIMITS,
  limitKeys,
  replaceScopeLimits,
  resolveLimit,
  scopeLimits,
} from '../limits.js';
import { CORE_PERMISSIONS, permissionKeys } from '../permissions.js';

/**
 * Security section — the backend for access control, sessions, audit and the
 * summary. Usage limits live in their own file (limits.ts) but their routes
 * join here, under the same mental prefix.
 *
 * Two permissions govern everything: security:read to view, security:manage to
 * change. Admin satisfies both through '*'; moderator only gets :read.
 */
export function registerSecurityRoutes(app: FastifyInstance): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const KNOWN = permissionKeys();

  const roleByName = (name: string): { id: string; name: string } | undefined =>
    app.db.prepare('SELECT id, name FROM roles WHERE name = ?').get(name) as
      | { id: string; name: string }
      | undefined;

  const roleHasWildcard = (roleId: string): boolean =>
    app.db.prepare("SELECT 1 FROM role_permissions WHERE role_id = ? AND permission = '*'").get(roleId) != null;

  // ── Access: catalogue ────────────────────────────────────────────────────
  r.get(
    '/permissions',
    {
      schema: { tags: ['security'], summary: 'Catalog of known permissions' },
      preHandler: requirePermission('security:read'),
    },
    async () => CORE_PERMISSIONS,
  );

  // ── Access: roles with their permissions ─────────────────────────────────
  r.get(
    '/roles/detail',
    {
      schema: { tags: ['security'], summary: 'Roles and their granted permissions' },
      preHandler: requirePermission('security:read'),
    },
    async () => {
      const roles = app.db.prepare('SELECT id, name FROM roles ORDER BY name').all() as {
        id: string;
        name: string;
      }[];
      const grants = app.db.prepare('SELECT role_id, permission FROM role_permissions').all() as {
        role_id: string;
        permission: string;
      }[];
      return roles.map((role) => {
        const own = grants.filter((g) => g.role_id === role.id);
        return {
          id: role.id,
          name: role.name,
          // '*' isn't editable in the matrix: it just marks the role as "has all".
          wildcard: own.some((g) => g.permission === '*'),
          permissions: own.filter((g) => g.permission !== '*').map((g) => g.permission),
        };
      });
    },
  );

  r.put(
    '/roles/:name/permissions',
    {
      schema: {
        tags: ['security'],
        summary: 'Set a role\'s permissions',
        params: z.object({ name: z.string() }),
        body: z.object({ permissions: z.array(z.string()) }),
      },
      preHandler: requirePermission('security:manage'),
    },
    async (req, reply) => {
      const role = roleByName(req.params.name);
      if (!role) return reply.code(404).send({ error: 'Role not found' });
      // The super-admin role isn't editable here: removing a permission would
      // be inert ('*' satisfies everything) while looking like it worked.
      if (roleHasWildcard(role.id)) {
        return reply.code(400).send({ error: "The admin role can't be edited" });
      }
      const invalid = req.body.permissions.filter((p) => !KNOWN.has(p));
      if (invalid.length) {
        return reply.code(400).send({ error: `Unknown permissions: ${invalid.join(', ')}` });
      }
      // Anti-lockout: you can't strip security:manage from your own role, or
      // you'd have no way back in here.
      if (req.user!.role === role.name && !req.body.permissions.includes('security:manage')) {
        return reply.code(400).send({ error: "You can't remove security:manage from your own role" });
      }
      const perms = [...new Set(req.body.permissions)];
      app.db.transaction(() => {
        app.db.prepare("DELETE FROM role_permissions WHERE role_id = ? AND permission != '*'").run(role.id);
        const insert = app.db.prepare('INSERT INTO role_permissions (role_id, permission) VALUES (?, ?)');
        for (const p of perms) insert.run(role.id, p);
      })();
      app.audit(req, 'security.role_permissions', 'role', role.id, { permissions: perms });
      return { ok: true };
    },
  );

  // ── Access: per-user overrides ───────────────────────────────────────────
  const userById = (id: string): { id: string; role_id: string; role: string } | undefined =>
    app.db
      .prepare('SELECT u.id, u.role_id, r.name AS role FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?')
      .get(id) as { id: string; role_id: string; role: string } | undefined;

  r.get(
    '/users/:id/permissions',
    {
      schema: {
        tags: ['security'],
        summary: 'A user\'s effective permissions and overrides',
        params: z.object({ id: z.string() }),
      },
      preHandler: requirePermission('security:read'),
    },
    async (req, reply) => {
      const user = userById(req.params.id);
      if (!user) return reply.code(404).send({ error: 'User not found' });
      const effective = loadPermissions(app.db, user.role_id, user.id);
      const overrides = app.db
        .prepare('SELECT permission, effect FROM user_permissions WHERE user_id = ?')
        .all(user.id) as { permission: string; effect: 'grant' | 'deny' }[];
      return {
        role: user.role,
        wildcard: effective.has('*'),
        effective: [...effective],
        overrides,
      };
    },
  );

  r.put(
    '/users/:id/permissions',
    {
      schema: {
        tags: ['security'],
        summary: 'Set a user\'s access overrides',
        params: z.object({ id: z.string() }),
        body: z.object({
          overrides: z.array(
            z.object({ permission: z.string(), effect: z.enum(['grant', 'deny']) }),
          ),
        }),
      },
      preHandler: requirePermission('security:manage'),
    },
    async (req, reply) => {
      const user = userById(req.params.id);
      if (!user) return reply.code(404).send({ error: 'User not found' });
      // An admin can't be adjusted by override: denies are ignored during
      // resolution (loadPermissions protects '*'), so the edit would be dead.
      if (roleHasWildcard(user.role_id)) {
        return reply.code(400).send({ error: "An admin's permissions can't be overridden" });
      }
      const invalid = req.body.overrides.filter((o) => !KNOWN.has(o.permission));
      if (invalid.length) {
        return reply
          .code(400)
          .send({ error: `Unknown permissions: ${invalid.map((o) => o.permission).join(', ')}` });
      }
      // Anti-lockout: don't deny yourself access to this section.
      if (
        user.id === req.user!.id &&
        req.body.overrides.some((o) => o.effect === 'deny' && o.permission.startsWith('security:'))
      ) {
        return reply.code(400).send({ error: "You can't deny yourself security access" });
      }
      app.db.transaction(() => {
        app.db.prepare('DELETE FROM user_permissions WHERE user_id = ?').run(user.id);
        const insert = app.db.prepare(
          'INSERT INTO user_permissions (user_id, permission, effect) VALUES (?, ?, ?)',
        );
        for (const o of req.body.overrides) insert.run(user.id, o.permission, o.effect);
      })();
      app.audit(req, 'security.user_permissions', 'user', user.id, { overrides: req.body.overrides });
      return { ok: true };
    },
  );

  // ── Limites de uso ───────────────────────────────────────────────────────
  const KNOWN_LIMITS = limitKeys();
  const limitValues = z.record(z.string(), z.number().int().min(0).nullable());

  const invalidLimitKeys = (values: Record<string, unknown>): string[] =>
    Object.keys(values).filter((k) => !KNOWN_LIMITS.has(k));

  r.get(
    '/limits',
    {
      schema: { tags: ['security'], summary: 'Catalog of limits and per-role values' },
      preHandler: requirePermission('security:read'),
    },
    async () => {
      const roles = app.db.prepare('SELECT id, name FROM roles ORDER BY name').all() as {
        id: string;
        name: string;
      }[];
      return {
        catalog: CORE_LIMITS,
        roles: roles.map((role) => ({
          name: role.name,
          values: scopeLimits(app.db, 'role', role.id),
        })),
      };
    },
  );

  r.put(
    '/roles/:name/limits',
    {
      schema: {
        tags: ['security'],
        summary: 'Set a role\'s limits',
        params: z.object({ name: z.string() }),
        body: z.object({ values: limitValues }),
      },
      preHandler: requirePermission('security:manage'),
    },
    async (req, reply) => {
      const role = roleByName(req.params.name);
      if (!role) return reply.code(404).send({ error: 'Role not found' });
      const invalid = invalidLimitKeys(req.body.values);
      if (invalid.length) {
        return reply.code(400).send({ error: `Unknown limits: ${invalid.join(', ')}` });
      }
      replaceScopeLimits(app.db, 'role', role.id, req.body.values);
      app.audit(req, 'security.role_limits', 'role', role.id, req.body.values);
      return { ok: true };
    },
  );

  r.get(
    '/users/:id/limits',
    {
      schema: {
        tags: ['security'],
        summary: 'A user\'s effective limits and overrides',
        params: z.object({ id: z.string() }),
      },
      preHandler: requirePermission('security:read'),
    },
    async (req, reply) => {
      const user = userById(req.params.id);
      if (!user) return reply.code(404).send({ error: 'User not found' });
      const effective: Record<string, number | null> = {};
      for (const limit of CORE_LIMITS) {
        effective[limit.key] = resolveLimit(app.db, user.id, user.role_id, limit.key);
      }
      return { effective, overrides: scopeLimits(app.db, 'user', user.id) };
    },
  );

  r.put(
    '/users/:id/limits',
    {
      schema: {
        tags: ['security'],
        summary: 'Set a user\'s limit overrides',
        params: z.object({ id: z.string() }),
        body: z.object({ values: limitValues }),
      },
      preHandler: requirePermission('security:manage'),
    },
    async (req, reply) => {
      const user = userById(req.params.id);
      if (!user) return reply.code(404).send({ error: 'User not found' });
      const invalid = invalidLimitKeys(req.body.values);
      if (invalid.length) {
        return reply.code(400).send({ error: `Unknown limits: ${invalid.join(', ')}` });
      }
      replaceScopeLimits(app.db, 'user', user.id, req.body.values);
      app.audit(req, 'security.user_limits', 'user', user.id, req.body.values);
      return { ok: true };
    },
  );

  // ── Sessions and devices ─────────────────────────────────────────────────
  r.get(
    '/users/:id/sessions',
    {
      schema: {
        tags: ['security'],
        summary: 'A user\'s sessions (devices)',
        params: z.object({ id: z.string() }),
      },
      preHandler: requirePermission('security:read'),
    },
    async (req, reply) => {
      if (userById(req.params.id) == null) return reply.code(404).send({ error: 'User not found' });
      return app.db
        .prepare(
          `SELECT id, device_name, created_at, last_used_at, expires_at, revoked_at,
                  (revoked_at IS NULL AND expires_at > ?) AS active
           FROM sessions WHERE user_id = ? ORDER BY created_at DESC`,
        )
        .all(now(), req.params.id);
    },
  );

  r.delete(
    '/sessions/:id',
    {
      schema: {
        tags: ['security'],
        summary: 'Revoke a session (remote logout)',
        params: z.object({ id: z.string() }),
      },
      preHandler: requirePermission('security:manage'),
    },
    async (req, reply) => {
      const result = app.db
        .prepare('UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
        .run(now(), req.params.id);
      if (result.changes === 0) {
        return reply.code(404).send({ error: 'Session not found or already revoked' });
      }
      app.audit(req, 'security.session_revoke', 'session', req.params.id);
      return { ok: true };
    },
  );

  // The audit log is read via GET /audit (core/routes/meta.ts), which already
  // joins the author and paginates — not duplicated here.

  // ── Security summary ─────────────────────────────────────────────────────
  r.get(
    '/security/overview',
    {
      schema: { tags: ['security'], summary: 'Security status summary' },
      preHandler: requirePermission('security:read'),
    },
    async () => {
      const activeUsers = (
        app.db.prepare('SELECT COUNT(*) AS n FROM users WHERE deleted_at IS NULL').get() as { n: number }
      ).n;
      const activeSessions = (
        app.db
          .prepare('SELECT COUNT(*) AS n FROM sessions WHERE revoked_at IS NULL AND expires_at > ?')
          .get(now()) as { n: number }
      ).n;
      const recentAudit = app.db
        .prepare(
          `SELECT a.id, a.ts, a.user_id, u.display_name AS user_name, a.action, a.entity, a.entity_id
           FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
           ORDER BY a.id DESC LIMIT 10`,
        )
        .all();
      return {
        users: { active: activeUsers, online: app.presence.online().length },
        sessions: { active: activeSessions },
        storage: app.storage.status(),
        recentAudit,
      };
    },
  );
}
