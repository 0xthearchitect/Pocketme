import { useEffect, useState } from 'react';
import { api } from './api';
import { realtime } from './ws';

/** The set of online users, seeded by /presence and kept up to date by
 * realtime presence.changed events. */
export function usePresence(): Set<string> {
  const [online, setOnline] = useState<Set<string>>(new Set());

  useEffect(() => {
    api<{ online: string[] }>('GET', '/presence')
      .then((r) => setOnline(new Set(r.online)))
      .catch(() => undefined);
    return realtime.on((event) => {
      if (event.type !== 'presence.changed') return;
      const { user_id, online: isOnline } = event.data as { user_id: string; online: boolean };
      setOnline((prev) => {
        const next = new Set(prev);
        if (isOnline) next.add(user_id);
        else next.delete(user_id);
        return next;
      });
    });
  }, []);

  return online;
}
