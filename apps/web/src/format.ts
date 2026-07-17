/** Formatação partilhada entre vistas. Sem estado e sem React. */

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];

/** Bytes em binário (1 KB = 1024 B), como o resto do sistema operativo conta. */
export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const power = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), UNITS.length - 1);
  const value = bytes / 1024 ** power;
  return `${value.toFixed(value < 10 && power > 0 ? 1 : 0)} ${UNITS[power]}`;
}

/** A unidade em que se pensa um teto de disco. */
export const GIB = 1024 ** 3;
