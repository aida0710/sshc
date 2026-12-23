type LockRequest = { mode: LockMode; start: () => void };

// fakeWebLocks は、同じアドレスを開いているタブが分け合う Web Locks である。jsdom には無い。求めた順に渡し、"shared" どうしは
// 同時に渡す。
export function fakeWebLocks(): LockManager {
  const holders = new Map<string, LockMode[]>();
  const waiting = new Map<string, LockRequest[]>();
  const holdersOf = (name: string) => holders.get(name) ?? [];
  const waitingFor = (name: string) => waiting.get(name) ?? [];
  const available = (name: string, mode: LockMode) =>
    holdersOf(name).length === 0 || (mode === "shared" && holdersOf(name).every((held) => held === "shared"));
  const startNext = (name: string) => {
    const next = waitingFor(name)[0];
    if (next === undefined || !available(name, next.mode)) return;
    waiting.set(name, waitingFor(name).slice(1));
    next.start();
    startNext(name);
  };
  const hold = async (name: string, mode: LockMode, granted: (lock: Lock | null) => unknown) => {
    holders.set(name, [...holdersOf(name), mode]);
    try {
      return await granted({ name, mode });
    } finally {
      const held = holdersOf(name);
      holders.set(name, held.filter((_, index) => index !== held.indexOf(mode)));
      startNext(name);
    }
  };
  const request = async (name: string, options: LockOptions, granted: (lock: Lock | null) => unknown) => {
    const { mode = "exclusive", ifAvailable = false, signal } = options;
    signal?.throwIfAborted();
    if (waitingFor(name).length === 0 && available(name, mode)) return hold(name, mode, granted);
    if (ifAvailable) return granted(null);
    await new Promise<void>((resolve, reject) => {
      const entry: LockRequest = { mode, start: resolve };
      waiting.set(name, [...waitingFor(name), entry]);
      signal?.addEventListener("abort", () => {
        waiting.set(name, waitingFor(name).filter((candidate) => candidate !== entry));
        reject(new DOMException("Aborted", "AbortError"));
      }, { once: true });
    });
    return hold(name, mode, granted);
  };
  return { request } as unknown as LockManager;
}
