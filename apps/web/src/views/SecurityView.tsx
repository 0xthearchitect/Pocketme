import { Monitor, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api, can, type Me } from '../api';
import { avatarFace } from '../avatar';
import { formatBytes } from '../format';
import { Select } from '../Select';
import { usePresence } from '../usePresence';
import { DeskCard } from '../shell/desk/DeskCard';

/**
 * Secção de Segurança — o posto de controlo do servidor, centrado em quem
 * usa: a aba principal é "Pessoas", onde escolhes um utilizador e mandas em
 * tudo o que é dele (papel, permissões, limites, sessões) num só painel. Os
 * valores-base por papel, a auditoria e o resumo são secundários.
 *
 * Tudo por baixo segue "base por papel → override por utilizador": o RBAC
 * manda pelo papel e um override ajusta a pessoa. Ver core/routes/security.ts.
 */

type Tab = 'people' | 'roles' | 'audit' | 'overview';

const TABS: { key: Tab; label: string }[] = [
  { key: 'people', label: 'People' },
  { key: 'roles', label: 'Roles' },
  { key: 'audit', label: 'Audit' },
  { key: 'overview', label: 'Overview' },
];

export function SecurityView(): JSX.Element {
  const [me, setMe] = useState<Me | null>(null);
  const [tab, setTab] = useState<Tab>('people');

  useEffect(() => {
    void api<Me>('GET', '/auth/me').then(setMe);
  }, []);

  const manageSec = me ? can(me, 'security:manage') : false;
  const manageUsers = me ? can(me, 'users:manage') : false;

  return (
    <div className="security">
      <div className="sec-tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            className={`btn ${tab === t.key ? '' : 'ghost'}`}
            onClick={() => setTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'people' && <PeopleTab me={me} manageSec={manageSec} manageUsers={manageUsers} />}
      {tab !== 'people' && (
        <div className="sec-scroll">
          {tab === 'roles' && <RolesTab manage={manageSec} />}
          {tab === 'audit' && <AuditTab />}
          {tab === 'overview' && <OverviewTab />}
        </div>
      )}
    </div>
  );
}

// ── Tipos partilhados ────────────────────────────────────────────────────────

interface UserRow {
  id: string;
  username: string;
  display_name: string;
  avatar_color: string | null;
  avatar_image: string | null;
  role: string;
  active: number;
}
interface PermissionMeta {
  key: string;
  module: string;
  label: string;
}
interface RoleDetail {
  id: string;
  name: string;
  wildcard: boolean;
  permissions: string[];
}
interface UserPerms {
  role: string;
  wildcard: boolean;
  effective: string[];
  overrides: { permission: string; effect: 'grant' | 'deny' }[];
}
interface LimitMeta {
  key: string;
  module: string;
  kind: 'bytes' | 'count' | 'rate';
  label: string;
  default: number | null;
}
interface LimitsResponse {
  catalog: LimitMeta[];
  roles: { name: string; values: Record<string, number | null> }[];
}
interface UserLimits {
  effective: Record<string, number | null>;
  overrides: Record<string, number | null>;
}
interface Session {
  id: string;
  device_name: string;
  created_at: string;
  last_used_at: string;
  expires_at: string;
  revoked_at: string | null;
  active: number;
}
interface AuditRow {
  id: number;
  ts: string;
  user_id: string | null;
  user_name: string | null;
  action: string;
  entity: string | null;
  entity_id: string | null;
}

// ── Pessoas: a lista + o painel de controlo por utilizador ───────────────────

function PeopleTab({
  me,
  manageSec,
  manageUsers,
}: {
  me: Me | null;
  manageSec: boolean;
  manageUsers: boolean;
}): JSX.Element {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [roles, setRoles] = useState<RoleDetail[]>([]);
  const [permCatalog, setPermCatalog] = useState<PermissionMeta[]>([]);
  const [limitCatalog, setLimitCatalog] = useState<LimitMeta[]>([]);
  const [selected, setSelected] = useState<string>('');
  const [error, setError] = useState('');
  const online = usePresence();

  const loadUsers = async (): Promise<void> => {
    setUsers(await api<UserRow[]>('GET', '/users'));
  };
  useEffect(() => {
    Promise.all([
      api<UserRow[]>('GET', '/users'),
      api<RoleDetail[]>('GET', '/roles/detail'),
      api<PermissionMeta[]>('GET', '/permissions'),
      api<LimitsResponse>('GET', '/limits'),
    ])
      .then(([u, r, p, l]) => {
        setUsers(u);
        setRoles(r);
        setPermCatalog(p);
        setLimitCatalog(l.catalog);
        if (u[0]) setSelected(u[0].id);
      })
      .catch((e) => setError((e as Error).message));
  }, []);

  const current = users.find((u) => u.id === selected) ?? null;

  if (error) return <p className="error-text" role="alert">{error}</p>;

  return (
    <div className="sec-people">
      <aside className="sec-people-list">
        {users.map((u) => {
          const face = avatarFace(u.display_name, u.avatar_color, u.avatar_image);
          return (
            <button
              key={u.id}
              type="button"
              className={`sec-person ${selected === u.id ? 'active' : ''}`}
              style={{ opacity: u.active ? 1 : 0.5 }}
              onClick={() => setSelected(u.id)}
            >
              <span className="user-chip-avatar" style={face.style}>
                {face.initials}
                <span className={`status-dot ${online.has(u.id) ? 'online' : ''}`} />
              </span>
              <span className="sec-person-name">
                <strong>{u.display_name}</strong>
                <span className="badge">{u.role}</span>
              </span>
            </button>
          );
        })}
      </aside>

      <div className="sec-people-detail">
        {current ? (
          <UserControl
            key={current.id}
            user={current}
            me={me}
            roles={roles}
            permCatalog={permCatalog}
            limitCatalog={limitCatalog}
            manageSec={manageSec}
            manageUsers={manageUsers}
            online={online.has(current.id)}
            onChanged={loadUsers}
          />
        ) : (
          <p className="empty-state">Choose a person on the left.</p>
        )}
      </div>
    </div>
  );
}

function UserControl({
  user,
  me,
  roles,
  permCatalog,
  limitCatalog,
  manageSec,
  manageUsers,
  online,
  onChanged,
}: {
  user: UserRow;
  me: Me | null;
  roles: RoleDetail[];
  permCatalog: PermissionMeta[];
  limitCatalog: LimitMeta[];
  manageSec: boolean;
  manageUsers: boolean;
  online: boolean;
  onChanged: () => Promise<void>;
}): JSX.Element {
  const [perms, setPerms] = useState<UserPerms | null>(null);
  const [permEdits, setPermEdits] = useState<Record<string, 'inherit' | 'grant' | 'deny'>>({});
  const [limits, setLimits] = useState<UserLimits | null>(null);
  const [limitEdits, setLimitEdits] = useState<Record<string, string>>({});
  const [sessions, setSessions] = useState<Session[]>([]);
  const [error, setError] = useState('');
  const [flash, setFlash] = useState('');

  const face = avatarFace(user.display_name, user.avatar_color, user.avatar_image);
  const isSelf = me?.id === user.id;
  const byModule = useMemo(() => groupByModule(permCatalog), [permCatalog]);
  const activeSessions = sessions.filter((s) => s.active === 1);

  const load = async (): Promise<void> => {
    setError('');
    const [p, l, s] = await Promise.all([
      api<UserPerms>('GET', `/users/${user.id}/permissions`),
      api<UserLimits>('GET', `/users/${user.id}/limits`),
      api<Session[]>('GET', `/users/${user.id}/sessions`),
    ]);
    setPerms(p);
    const pe: Record<string, 'inherit' | 'grant' | 'deny'> = {};
    for (const o of p.overrides) pe[o.permission] = o.effect;
    setPermEdits(pe);
    setLimits(l);
    const le: Record<string, string> = {};
    for (const meta of limitCatalog) le[meta.key] = toDisplay(meta.key, l.overrides[meta.key] ?? null);
    setLimitEdits(le);
    setSessions(s);
  };
  useEffect(() => {
    load().catch((e) => setError((e as Error).message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.id]);

  const say = (m: string): void => {
    setFlash(m);
    window.setTimeout(() => setFlash(''), 1800);
  };

  const roleHas = (perm: string): boolean => {
    const rd = roles.find((r) => r.name === user.role);
    return rd?.wildcard === true || (rd?.permissions.includes(perm) ?? false);
  };

  const changeRole = async (role: string): Promise<void> => {
    setError('');
    try {
      await api('PATCH', `/users/${user.id}`, { role });
      await onChanged();
      await load();
      say('Role updated');
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const savePerms = async (): Promise<void> => {
    setError('');
    try {
      const overrides = Object.entries(permEdits)
        .filter(([, v]) => v !== 'inherit')
        .map(([permission, effect]) => ({ permission, effect: effect as 'grant' | 'deny' }));
      await api('PUT', `/users/${user.id}/permissions`, { overrides });
      await load();
      say('Permissions saved');
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const saveLimits = async (): Promise<void> => {
    setError('');
    try {
      const values: Record<string, number> = {};
      for (const [key, text] of Object.entries(limitEdits)) {
        const v = fromDisplay(key, text);
        if (v !== undefined) values[key] = v;
      }
      await api('PUT', `/users/${user.id}/limits`, { values });
      await load();
      say('Limits saved');
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const revoke = async (sessionId: string): Promise<void> => {
    setError('');
    try {
      await api('DELETE', `/sessions/${sessionId}`);
      await load();
      say('Session revoked');
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const resetPassword = async (): Promise<void> => {
    const pw = prompt(`New password for ${user.display_name} (min. 8 characters):`);
    if (!pw) return;
    try {
      await api('POST', `/users/${user.id}/password`, { password: pw });
      say('Password reset');
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const toggleActive = async (): Promise<void> => {
    setError('');
    try {
      await api('PATCH', `/users/${user.id}`, { active: !user.active });
      await onChanged();
      say(user.active ? 'Account deactivated' : 'Account reactivated');
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="sec-user">
      <header className="sec-user-head">
        <span className="user-chip-avatar lg" style={face.style}>
          {face.initials}
          <span className={`status-dot ${online ? 'online' : ''}`} />
        </span>
        <div className="sec-user-id">
          <h2>{user.display_name}</h2>
          <span className="sec-user-sub">@{user.username} · {online ? 'online' : user.active ? 'active' : 'inactive'}</span>
        </div>
        {manageUsers && !isSelf && (
          <div className="row" style={{ marginLeft: 'auto', gap: 6 }}>
            <button type="button" className="btn ghost" onClick={() => void resetPassword()}>Reset password</button>
            <button type="button" className={`btn ghost ${user.active ? 'danger' : ''}`} onClick={() => void toggleActive()}>
              {user.active ? 'Deactivate' : 'Reactivate'}
            </button>
          </div>
        )}
      </header>

      {error && <p className="error-text" role="alert">{error}</p>}
      {flash && <p className="sec-flash">{flash}</p>}

      {/* Papel */}
      <section className="sec-section">
        <div className="sec-section-head"><h3>Role</h3></div>
        {isSelf ? (
          <p className="empty-state" style={{ textAlign: 'left' }}>
            This is you — you can't change your own role here, to avoid locking yourself out.
          </p>
        ) : (
          <label className="field" style={{ maxWidth: 220, margin: 0 }}>
            <Select
              className="block"
              value={user.role}
              options={roles.map((r) => r.name)}
              disabled={!manageUsers}
              ariaLabel="Role"
              onChange={(role) => void changeRole(role)}
            />
          </label>
        )}
      </section>

      {perms?.wildcard ? (
        <section className="sec-section">
          <p className="empty-state" style={{ textAlign: 'left' }}>
            This is an admin — full access and limits, not adjustable per person.
          </p>
        </section>
      ) : (
        <>
          {/* Permissões */}
          <section className="sec-section">
            <div className="sec-section-head">
              <h3>Permissions</h3>
              {manageSec && <button type="button" className="btn" onClick={() => void savePerms()}>Save</button>}
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table className="table">
                <thead>
                  <tr><th>Permission</th><th>From role</th><th className="num">For this user</th></tr>
                </thead>
                <tbody>
                  {byModule.map(([module, list]) => (
                    <>
                      <tr key={`h-${module}`} className="sec-matrix-group"><td colSpan={3}>{module}</td></tr>
                      {list.map((p) => {
                        const state = permEdits[p.key] ?? 'inherit';
                        const base = roleHas(p.key);
                        const effective = state === 'grant' ? true : state === 'deny' ? false : base;
                        return (
                          <tr key={p.key}>
                            <td title={p.key}>{p.label}</td>
                            <td>{base ? <span className="badge ok">yes</span> : <span className="badge">no</span>}</td>
                            <td className="num">
                              <span className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
                                <span className={`badge ${effective ? 'ok' : ''}`}>{effective ? 'yes' : 'no'}</span>
                                <Select
                                  value={state}
                                  disabled={!manageSec}
                                  ariaLabel={`Override for ${p.label}`}
                                  options={[
                                    { value: 'inherit', label: 'Inherit' },
                                    { value: 'grant', label: 'Grant' },
                                    { value: 'deny', label: 'Deny' },
                                  ]}
                                  onChange={(v) =>
                                    setPermEdits((prev) => ({ ...prev, [p.key]: v as 'inherit' | 'grant' | 'deny' }))
                                  }
                                />
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Limites */}
          <section className="sec-section">
            <div className="sec-section-head">
              <h3>Usage limits</h3>
              {manageSec && <button type="button" className="btn" onClick={() => void saveLimits()}>Save</button>}
            </div>
            {limits && (
              <div style={{ overflowX: 'auto' }}>
                <table className="table">
                  <thead>
                    <tr><th>Limit</th><th className="num">In effect</th><th className="num">Override</th></tr>
                  </thead>
                  <tbody>
                    {limitCatalog.map((meta) => {
                      const eff = limits.effective[meta.key];
                      return (
                        <tr key={meta.key}>
                          <td title={meta.key}>{meta.label} <span style={{ color: 'var(--text-dim)' }}>({unitOf(meta.key).label})</span></td>
                          <td className="num" style={{ color: 'var(--text-dim)' }}>{eff == null ? '∞' : toDisplay(meta.key, eff)}</td>
                          <td className="num">
                            <input
                              className="input sm"
                              style={{ width: 90, textAlign: 'right' }}
                              type="number"
                              min={0}
                              placeholder="inherit"
                              disabled={!manageSec}
                              value={limitEdits[meta.key] ?? ''}
                              onChange={(e) => setLimitEdits((prev) => ({ ...prev, [meta.key]: e.target.value }))}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      {/* Sessões — só as ativas. As revogadas/expiradas saem daqui (o histórico
          de revogações vive na Auditoria), para o painel não acumular lixo. */}
      <section className="sec-section">
        <div className="sec-section-head"><h3>Sessions and devices</h3></div>
        {activeSessions.length === 0 ? (
          <p className="empty-state" style={{ textAlign: 'left' }}>No active sessions.</p>
        ) : (
          <table className="table">
            <tbody>
              {activeSessions.map((s) => (
                <tr key={s.id}>
                  <td><span className="row"><Monitor size={15} aria-hidden /> {s.device_name}</span></td>
                  <td style={{ color: 'var(--text-dim)' }}>{formatTime(s.last_used_at)}</td>
                  <td><span className="badge ok">active</span></td>
                  <td className="num">
                    {manageSec && (
                      <button type="button" className="btn ghost icon danger" title="Revoke (remote logout)" onClick={() => void revoke(s.id)}>
                        <Trash2 size={15} />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

// ── Papéis: os valores-base que se aplicam a toda a gente ────────────────────

function RolesTab({ manage }: { manage: boolean }): JSX.Element {
  const [catalog, setCatalog] = useState<PermissionMeta[]>([]);
  const [roles, setRoles] = useState<RoleDetail[]>([]);
  const [matrix, setMatrix] = useState<Record<string, Set<string>>>({});
  const [limits, setLimits] = useState<LimitsResponse | null>(null);
  const [limitEdits, setLimitEdits] = useState<Record<string, Record<string, string>>>({});
  const [error, setError] = useState('');
  const [flash, setFlash] = useState('');

  const load = async (): Promise<void> => {
    const [cat, rd, lim] = await Promise.all([
      api<PermissionMeta[]>('GET', '/permissions'),
      api<RoleDetail[]>('GET', '/roles/detail'),
      api<LimitsResponse>('GET', '/limits'),
    ]);
    setCatalog(cat);
    setRoles(rd);
    const nextM: Record<string, Set<string>> = {};
    for (const role of rd) nextM[role.name] = new Set(role.permissions);
    setMatrix(nextM);
    setLimits(lim);
    const nextL: Record<string, Record<string, string>> = {};
    for (const role of lim.roles) {
      const row: Record<string, string> = {};
      for (const meta of lim.catalog) row[meta.key] = toDisplay(meta.key, role.values[meta.key] ?? null);
      nextL[role.name] = row;
    }
    setLimitEdits(nextL);
  };
  useEffect(() => {
    load().catch((e) => setError((e as Error).message));
  }, []);

  const say = (m: string): void => {
    setFlash(m);
    window.setTimeout(() => setFlash(''), 1800);
  };
  const byModule = useMemo(() => groupByModule(catalog), [catalog]);

  const toggle = (roleName: string, perm: string): void => {
    setMatrix((prev) => {
      const set = new Set(prev[roleName]);
      if (set.has(perm)) set.delete(perm);
      else set.add(perm);
      return { ...prev, [roleName]: set };
    });
  };

  const editable = roles.filter((r) => !r.wildcard);

  // Um só botão para tudo: a matriz e os limites de todos os papéis já se
  // editam in-place nas próprias células — não faz sentido pedir para
  // escolher outra vez qual papel guardar.
  const saveAll = async (): Promise<void> => {
    setError('');
    try {
      await Promise.all(
        editable.map(async (r) => {
          await api('PUT', `/roles/${r.name}/permissions`, { permissions: [...(matrix[r.name] ?? [])] });
          const values: Record<string, number> = {};
          for (const [key, text] of Object.entries(limitEdits[r.name] ?? {})) {
            const v = fromDisplay(key, text);
            if (v !== undefined) values[key] = v;
          }
          await api('PUT', `/roles/${r.name}/limits`, { values });
        }),
      );
      await load();
      say('Roles saved');
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (error && roles.length === 0) return <p className="error-text" role="alert">{error}</p>;
  if (!limits) return <p className="empty-state">A carregar…</p>;

  return (
    <div>
      <div className="sec-section sec-section-head">
        <h3 style={{ fontSize: 'var(--fs-lg)' }}>Roles</h3>
        {manage && <button type="button" className="btn primary" onClick={() => void saveAll()}>Save changes</button>}
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
      {flash && <p className="sec-flash">{flash}</p>}
      <DeskCard title="Permissions by role" className="desk-card-full">
        <p className="empty-state" style={{ textAlign: 'left', margin: '0 0 12px' }}>
          These are the base values for each role. Per-person adjustments are made in the <strong>People</strong> tab. Admin has everything and can't be edited.
        </p>
        <div style={{ overflowX: 'auto' }}>
          <table className="table sec-matrix">
            <thead>
              <tr><th>Permission</th>{roles.map((r) => <th key={r.id} className="num">{r.name}{r.wildcard ? ' *' : ''}</th>)}</tr>
            </thead>
            <tbody>
              {byModule.map(([module, perms]) => (
                <>
                  <tr key={`h-${module}`} className="sec-matrix-group"><td colSpan={roles.length + 1}>{module}</td></tr>
                  {perms.map((p) => (
                    <tr key={p.key}>
                      <td title={p.key}>{p.label}</td>
                      {roles.map((r) => (
                        <td key={r.id} className="num">
                          {r.wildcard ? (
                            <span title="admin has all">✓</span>
                          ) : (
                            <input
                              type="checkbox"
                              checked={matrix[r.name]?.has(p.key) ?? false}
                              disabled={!manage}
                              onChange={() => toggle(r.name, p.key)}
                              aria-label={`${p.key} for ${r.name}`}
                            />
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </>
              ))}
            </tbody>
          </table>
        </div>
      </DeskCard>

      <DeskCard title="Limits by role" className="desk-card-full">
        <p className="empty-state" style={{ textAlign: 'left', margin: '0 0 12px' }}>Empty = no limit (inherits the default).</p>
        <div style={{ overflowX: 'auto' }}>
          <table className="table">
            <thead>
              <tr><th>Limit</th>{limits.roles.map((r) => <th key={r.name} className="num">{r.name}</th>)}</tr>
            </thead>
            <tbody>
              {limits.catalog.map((meta) => (
                <tr key={meta.key}>
                  <td title={meta.key}>{meta.label} <span style={{ color: 'var(--text-dim)' }}>({unitOf(meta.key).label})</span></td>
                  {limits.roles.map((r) => (
                    <td key={r.name} className="num">
                      <input
                        className="input sm"
                        style={{ width: 90, textAlign: 'right' }}
                        type="number"
                        min={0}
                        placeholder="∞"
                        disabled={!manage}
                        value={limitEdits[r.name]?.[meta.key] ?? ''}
                        onChange={(e) =>
                          setLimitEdits((prev) => ({ ...prev, [r.name]: { ...prev[r.name], [meta.key]: e.target.value } }))
                        }
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </DeskCard>
    </div>
  );
}

// ── Auditoria ────────────────────────────────────────────────────────────────

function AuditTab(): JSX.Element {
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [action, setAction] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  const load = async (before?: number): Promise<void> => {
    setError('');
    try {
      const params = new URLSearchParams({ limit: '50' });
      if (action) params.set('action', action);
      if (before !== undefined) params.set('before', String(before));
      const page = await api<AuditRow[]>('GET', `/audit?${params.toString()}`);
      setRows((prev) => (before === undefined ? page : [...prev, ...page]));
      setDone(page.length < 50);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [action]);

  return (
    <DeskCard title="Audit log" className="desk-card-full">
      <label className="field" style={{ maxWidth: 280 }}>
        <span className="label-text">Filter by action</span>
        <input className="input" placeholder="e.g. user.create" value={action} onChange={(e) => setAction(e.target.value)} />
      </label>
      {error && <p className="error-text" role="alert">{error}</p>}
      <table className="table">
        <thead>
          <tr><th>When</th><th>Who</th><th>Action</th><th>Target</th></tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td style={{ whiteSpace: 'nowrap', color: 'var(--text-dim)' }}>{formatTime(row.ts)}</td>
              <td>{row.user_name ?? 'system'}</td>
              <td><span className="badge">{row.action}</span></td>
              <td style={{ color: 'var(--text-dim)' }}>{row.entity ?? ''}{row.entity_id ? ` · ${row.entity_id.slice(0, 8)}` : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && <p className="empty-state">No records.</p>}
      {!done && rows.length > 0 && (
        <button type="button" className="btn" style={{ marginTop: 12 }} onClick={() => void load(rows[rows.length - 1]?.id)}>
          Load more
        </button>
      )}
    </DeskCard>
  );
}

// ── Resumo ───────────────────────────────────────────────────────────────────

interface Overview {
  users: { active: number; online: number };
  sessions: { active: number };
  storage: { used: number; limit: number | null; disk: number | null; full: boolean };
  recentAudit: AuditRow[];
}

function OverviewTab(): JSX.Element {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api<Overview>('GET', '/security/overview').then(setData).catch((e) => setError((e as Error).message));
  }, []);

  if (error) return <p className="error-text" role="alert">{error}</p>;
  if (!data) return <p className="empty-state">Loading…</p>;

  const { storage } = data;
  const limit = storage.limit ?? storage.disk ?? 0;
  const frac = limit > 0 ? Math.min(storage.used / limit, 1) : 0;

  return (
    <div className="sec-cards">
      <DeskCard title="Users">
        <div className="stat-row"><span>Active</span><strong className="stat-value">{data.users.active}</strong></div>
        <div className="stat-row"><span>Online now</span><strong className="stat-value ok">{data.users.online}</strong></div>
        <div className="stat-row"><span>Active sessions</span><strong className="stat-value">{data.sessions.active}</strong></div>
      </DeskCard>

      <DeskCard title="Storage">
        <div className="meter">
          <div className="meter-head">
            <span>Disk used</span>
            <strong>
              {formatBytes(storage.used)}
              <span className="meter-total"> of {storage.limit != null ? formatBytes(storage.limit) : storage.disk != null ? formatBytes(storage.disk) : '∞'}</span>
            </strong>
          </div>
          <div className="meter-track" role="meter" aria-valuenow={storage.used} aria-valuemin={0} aria-valuemax={limit}>
            <span className="meter-fill storage" style={{ width: frac > 0 ? `max(3px, ${frac * 100}%)` : '0' }} />
          </div>
        </div>
        {storage.full && <p className="error-text" style={{ marginTop: 8 }}>The machine's quota is full.</p>}
      </DeskCard>

      <DeskCard title="Recent activity" className="desk-card-full">
        {data.recentAudit.length === 0 ? (
          <p className="empty-state">No activity recorded.</p>
        ) : (
          <table className="table">
            <tbody>
              {data.recentAudit.map((row) => (
                <tr key={row.id}>
                  <td style={{ whiteSpace: 'nowrap', color: 'var(--text-dim)' }}>{formatTime(row.ts)}</td>
                  <td>{row.user_name ?? 'system'}</td>
                  <td><span className="badge">{row.action}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </DeskCard>
    </div>
  );
}

// ── Utilidades ───────────────────────────────────────────────────────────────

/** Unidade de apresentação por limite: os bytes mostram-se em MB (mais legível). */
const LIMIT_UNIT: Record<string, { label: string; factor: number }> = {
  'files.quota_bytes': { label: 'MB', factor: 1024 * 1024 },
  'files.max_file_bytes': { label: 'MB', factor: 1024 * 1024 },
  'chat.max_message_bytes': { label: 'bytes', factor: 1 },
  'chat.rate_per_min': { label: '/min', factor: 1 },
  'auth.max_sessions': { label: 'devices', factor: 1 },
  'files.download_rate_per_min': { label: '/min', factor: 1 },
};
const unitOf = (key: string) => LIMIT_UNIT[key] ?? { label: '', factor: 1 };
const toDisplay = (key: string, value: number | null): string =>
  value == null ? '' : String(value / unitOf(key).factor);
const fromDisplay = (key: string, text: string): number | undefined => {
  const t = text.trim();
  if (t === '') return undefined;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * unitOf(key).factor) : undefined;
};

function groupByModule(catalog: PermissionMeta[]): [string, PermissionMeta[]][] {
  const map = new Map<string, PermissionMeta[]>();
  for (const p of catalog) {
    const list = map.get(p.module) ?? [];
    list.push(p);
    map.set(p.module, list);
  }
  return [...map.entries()];
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}
