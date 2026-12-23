/** Pairing is retried without overlapping requests; transient failures keep the current code. */
export function startPairingFlow<T extends { code: string; roomId?: string | null; deviceToken?: string | null }>(deps: {
  findRoom: () => Promise<string | null>;
  init: () => Promise<T>;
  poll: (code: string) => Promise<T>;
  onCode: (code: string) => void;
  onRoom: (room: string, token?: string | null) => void;
  onRetry: () => void;
  onWaiting: () => void;
  isExpired: (error: unknown) => boolean;
  schedule: (callback: () => void, delay: number) => ReturnType<typeof setTimeout>;
  cancel: (timer: ReturnType<typeof setTimeout>) => void;
}): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const later = (fn: () => void, ms: number) => { if (!stopped) timer = deps.schedule(fn, ms); };
  const check = async (code: string) => {
    try {
      const session = await deps.poll(code);
      if (stopped) return;
      if (session.roomId && session.deviceToken) { deps.onRoom(session.roomId, session.deviceToken); return; }
      deps.onWaiting();
      later(() => { void check(code); }, 2500);
    } catch (error) {
      if (stopped) return;
      deps.onRetry();
      if (deps.isExpired(error)) {
        deps.onCode('');
        later(() => { void begin(); }, 5000);
      } else {
        later(() => { void check(code); }, 5000);
      }
    }
  };
  const begin = async () => {
    try {
      const room = await deps.findRoom();
      if (stopped) return;
      if (room) { deps.onRoom(room); return; }
      const session = await deps.init();
      if (stopped) return;
      deps.onCode(session.code);
      deps.onWaiting();
      later(() => { void check(session.code); }, 2500);
    } catch {
      if (stopped) return;
      deps.onRetry();
      later(() => { void begin(); }, 5000);
    }
  };
  void begin();
  return () => { stopped = true; if (timer !== undefined) deps.cancel(timer); };
}
