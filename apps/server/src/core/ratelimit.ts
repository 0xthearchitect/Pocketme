/**
 * In-memory rate limit, sliding window per key (e.g. userId in chat).
 *
 * Not a hard security boundary — the counter lives in the process and resets
 * with it — but enough for what it's for: stopping message floods. A personal
 * server has few users, so the memory cost is irrelevant.
 */
const hits = new Map<string, number[]>();

/**
 * Records an attempt and says whether it fits the limit: up to `perWindow` per
 * `windowMs`. A rejected attempt doesn't count towards the window, so knocking
 * repeatedly never pushes the unlock further away.
 */
export function allow(key: string, perWindow: number, windowMs: number): boolean {
  const at = Date.now();
  const cutoff = at - windowMs;
  const recent = (hits.get(key) ?? []).filter((t) => t > cutoff);
  if (recent.length >= perWindow) {
    hits.set(key, recent);
    return false;
  }
  recent.push(at);
  hits.set(key, recent);
  return true;
}

/** Test-only: clears the state between cases. */
export function resetRateLimits(): void {
  hits.clear();
}
