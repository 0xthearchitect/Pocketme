/**
 * Shared pieces of a Terraria server's config, used both by the store's install
 * wizard and by the Game Station. Mirrors TerrariaConfig on the server
 * (apps/server/src/modules/services.ts).
 */

/** A Terraria server's settings (mirrors TerrariaConfig on the server). */
export interface TerrariaConfig {
  worldSize: 1 | 2 | 3;
  difficulty: 0 | 1 | 2 | 3;
  worldName: string;
  maxPlayers: number;
  password: string;
  motd: string;
}

export const TERRARIA_DEFAULTS: TerrariaConfig = {
  worldSize: 2,
  difficulty: 0,
  worldName: 'Pocketme',
  maxPlayers: 8,
  password: '',
  motd: 'Welcome to a Pocketme Terraria server!',
};

export const WORLD_SIZES: { value: 1 | 2 | 3; label: string }[] = [
  { value: 1, label: 'Small' },
  { value: 2, label: 'Medium' },
  { value: 3, label: 'Large' },
];

export const DIFFICULTIES: { value: 0 | 1 | 2 | 3; label: string }[] = [
  { value: 0, label: 'Classic' },
  { value: 1, label: 'Expert' },
  { value: 2, label: 'Master' },
  { value: 3, label: 'Journey' },
];

export const worldSizeLabel = (v: number): string =>
  WORLD_SIZES.find((s) => s.value === v)?.label ?? String(v);
export const difficultyLabel = (v: number): string =>
  DIFFICULTIES.find((d) => d.value === v)?.label ?? String(v);

/**
 * Config fields for a Terraria server. `liveOnly` shows only the fields
 * "em quente" (max jogadores, password, MOTD — aplicam-se no arranque seguinte);
 * `worldOnly` shows only the creation-time ones (name, size and difficulty,
 * which apply only when generating a new world); with neither, it shows all.
 */
export function TerrariaFields({
  value,
  onChange,
  liveOnly = false,
  worldOnly = false,
  disabled = false,
}: {
  value: TerrariaConfig;
  onChange: (v: TerrariaConfig) => void;
  liveOnly?: boolean;
  worldOnly?: boolean;
  disabled?: boolean;
}): JSX.Element {
  const set = <K extends keyof TerrariaConfig>(k: K, v: TerrariaConfig[K]): void =>
    onChange({ ...value, [k]: v });
  return (
    <div className="svc-form">
      {!liveOnly && (
        <>
          <label className="field">
            <span className="label-text">World name</span>
            <input
              className="input"
              value={value.worldName}
              maxLength={32}
              disabled={disabled}
              onChange={(e) => set('worldName', e.target.value)}
            />
          </label>
          <div className="field">
            <span className="label-text">World size</span>
            <div className="svc-seg">
              {WORLD_SIZES.map((s) => (
                <button
                  key={s.value}
                  type="button"
                  className={`btn sm ${value.worldSize === s.value ? 'primary' : 'ghost'}`}
                  disabled={disabled}
                  onClick={() => set('worldSize', s.value)}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <span className="label-text">Difficulty</span>
            <div className="svc-seg">
              {DIFFICULTIES.map((d) => (
                <button
                  key={d.value}
                  type="button"
                  className={`btn sm ${value.difficulty === d.value ? 'primary' : 'ghost'}`}
                  disabled={disabled}
                  onClick={() => set('difficulty', d.value)}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>
        </>
      )}
      {!worldOnly && (
        <>
          <label className="field">
            <span className="label-text">Max players</span>
            <input
              className="input"
              type="number"
              min={1}
              max={255}
              value={value.maxPlayers}
              disabled={disabled}
              onChange={(e) => set('maxPlayers', Math.max(1, Math.min(255, Math.floor(Number(e.target.value)) || 1)))}
            />
          </label>
          <label className="field">
            <span className="label-text">Password <span className="svc-hint">(optional)</span></span>
            <input
              className="input"
              value={value.password}
              maxLength={64}
              placeholder="No password"
              disabled={disabled}
              onChange={(e) => set('password', e.target.value)}
            />
          </label>
          <label className="field">
            <span className="label-text">Message of the day</span>
            <input
              className="input"
              value={value.motd}
              maxLength={200}
              disabled={disabled}
              onChange={(e) => set('motd', e.target.value)}
            />
          </label>
        </>
      )}
    </div>
  );
}
