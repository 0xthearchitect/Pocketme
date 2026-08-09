/** Formatting shared between views. Stateless, and free of React. */

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];

/** Binary bytes (1 KB = 1024 B), the way the operating system counts. */
export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const power = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), UNITS.length - 1);
  const value = bytes / 1024 ** power;
  return `${value.toFixed(value < 10 && power > 0 ? 1 : 0)} ${UNITS[power]}`;
}

/** The unit a disk ceiling is thought about in. */
export const GIB = 1024 ** 3;
