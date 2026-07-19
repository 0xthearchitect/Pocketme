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
 * Secção de Segurança — o backend do controlo de acesso, sessões, auditoria e
 * resumo. Os limites de uso vivem no seu próprio ficheiro (limits.ts) mas as
 * suas rotas juntam-se aqui, no mesmo prefixo mental.
 *
 * Duas permissões governam tudo: security:read para ver, security:manage para
 * mexer. O admin satisfá-las pelo '*'; o moderator só tem :read (0010).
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

  // ── Acesso: catálogo ────────────────────────────────────────────────────
  r.get(
    '/permissions',
    {
      schema: { tags: ['security'], summary: 'Catálogo de permissões conhecidas' },
      preHandler: requirePermission('security:read'),
    },
    async () => CORE_PERMISSIONS,
  );

  // ── Acesso: papéis com as suas permissões ────────────────────────────────
  r.get(
    '/roles/detail',
    {
      schema: { tags: ['security'], summary: 'Papéis e as permissões concedidas' },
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
          // '*' não é editável na matriz: marca o papel como "tem tudo".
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
        summary: 'Definir as permissões de um papel',
        params: z.object({ name: z.string() }),
        body: z.object({ permissions: z.array(z.string()) }),
      },
      preHandler: requirePermission('security:manage'),
    },
    async (req, reply) => {
      const role = roleByName(req.params.name);
      if (!role) return reply.code(404).send({ error: 'Role not found' });
      // O papel do super-admin ('*') não se edita pela matriz: tirar-lhe uma
      // permissão seria inócuo ('*' satisfaz tudo) e dá a ilusão de o ter feito.
      if (roleHasWildcard(role.id)) {
        return reply.code(400).send({ error: "The admin role can't be edited" });
      }
      const invalid = req.body.permissions.filter((p) => !KNOWN.has(p));
      if (invalid.length) {
        return reply.code(400).send({ error: `Unknown permissions: ${invalid.join(', ')}` });
      }
      // Anti-lockout: quem está a mexer não pode tirar security:manage ao seu
      // próprio papel — ficaria sem forma de voltar aqui.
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

  // ── Acesso: overrides por utilizador ─────────────────────────────────────
  const userById = (id: string): { id: string; role_id: string; role: string } | undefined =>
    app.db
      .prepare('SELECT u.id, u.role_id, r.name AS role FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?')
      .get(id) as { id: string; role_id: string; role: string } | undefined;

  r.get(
    '/users/:id/permissions',
    {
      schema: {
        tags: ['security'],
        summary: 'Permissões efetivas e overrides de um utilizador',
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
        summary: 'Definir os overrides de acesso de um utilizador',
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
      // Um admin ('*') não se ajusta por override: os denies são ignorados na
      // resolução (loadPermissions protege o '*'), logo seria uma edição morta.
      if (roleHasWildcard(user.role_id)) {
        return reply.code(400).send({ error: "An admin's permissions can't be overridden" });
      }
      const invalid = req.body.overrides.filter((o) => !KNOWN.has(o.permission));
      if (invalid.length) {
        return reply
          .code(400)
          .send({ error: `Unknown permissions: ${invalid.map((o) => o.permission).join(', ')}` });
      }
      // Anti-lockout: não te negues a ti próprio o acesso a esta secção.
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
      schema: { tags: ['security'], summary: 'Catálogo de limites e valores por papel' },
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
        summary: 'Definir os limites de um papel',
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
        summary: 'Limites efetivos e overrides de um utilizador',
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
        summary: 'Definir os overrides de limite de um utilizador',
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

  // ── Sessões e dispositivos ───────────────────────────────────────────────
  r.get(
    '/users/:id/sessions',
    {
      schema: {
        tags: ['security'],
        summary: 'Sessões (dispositivos) de um utilizador',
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
        summary: 'Revogar uma sessão (logout remoto)',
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

  // A auditoria lê-se por GET /audit (core/routes/meta.ts), já com JOIN ao
  // autor e cursor — não se duplica aqui.

  // ── Resumo de segurança ──────────────────────────────────────────────────
  r.get(
    '/security/overview',
    {
      schema: { tags: ['security'], summary: 'Resumo do estado de segurança' },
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
