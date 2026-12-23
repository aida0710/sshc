import { takeConnection } from "./connectionLimit";

// 一度に受け取るダウンロードの数。ダウンロードは、最後の1バイトを受け取るまで接続を1本持ち続ける。ブラウザがsshcエンジンへ
// 開く接続は6本までなので、半分をほかの要求に残す。
export const maximumDownloads = 3;

// 接続の6本は、同じsshcエンジンを開いているタブ全体で分け合うので、ダウンロードの数もタブ全体で数える。
const lockNames = Array.from({ length: maximumDownloads }, (_, index) => `sshc.download-connection.${index}`);

// DownloadConnection は、1つのダウンロードが使う接続である。
export type DownloadConnection = {
  // ready は、接続を実際に使えるようになるまで待つ。ほかのタブのダウンロードや、送っている途中のアップロードが終わるのを
  // 待つことがある。
  ready(signal: AbortSignal): Promise<void>;
  // suspend は、受け取れないあいだ、接続をほかのダウンロードに譲る。次の ready で取り直す。
  suspend(): void;
  release(): void;
};

// DownloadConnections は、ダウンロードが使う接続を、始める前に取らせる。始めてから待つと、sshcエンジンは、進まない転送を
// 途中で切れたものとして失敗にする。
export class DownloadConnections {
  private reserved = 0;
  // 譲った接続を取り直すのを待っているダウンロード。空いた接続は、待機中のものより先に渡す。
  private readonly regaining: (() => void)[] = [];
  private readonly listeners = new Set<() => void>();

  constructor(private readonly locks: LockManager | undefined = globalThis.navigator?.locks) {}

  // reserve は、このページで受け取っているダウンロードが上限より少なければ、1本を取る。上限なら null を返す。
  reserve(): DownloadConnection | null {
    if (this.reserved >= maximumDownloads) return null;
    this.reserved += 1;
    // 取った順に並べた、返すための関数。空なら、接続を持っていない。
    let held: (() => void)[] = [() => this.free()];
    let isReady = false;
    const release = () => {
      const releasing = held;
      held = [];
      isReady = false;
      for (const giveBack of releasing.reverse()) giveBack();
    };
    return {
      ready: async (signal) => {
        if (isReady) return;
        if (held.length === 0) held.push(await this.regain(signal));
        if (this.locks !== undefined) held.push(await takeAnyLock(this.locks, signal));
        held.push(await takeConnection({ forwarded: false, file: true }, signal));
        isReady = true;
      },
      suspend: release,
      release,
    };
  }

  private regain(signal: AbortSignal): Promise<() => void> {
    signal.throwIfAborted();
    const giveBack = () => this.free();
    if (this.reserved < maximumDownloads) {
      this.reserved += 1;
      return Promise.resolve(giveBack);
    }
    return new Promise((resolve, reject) => {
      const take = () => {
        signal.removeEventListener("abort", giveUp);
        this.reserved += 1;
        resolve(giveBack);
      };
      const giveUp = () => {
        this.regaining.splice(this.regaining.indexOf(take), 1);
        reject(signal.reason as Error);
      };
      signal.addEventListener("abort", giveUp, { once: true });
      this.regaining.push(take);
    });
  }

  private free(): void {
    this.reserved -= 1;
    const next = this.regaining.shift();
    if (next !== undefined) next();
    else for (const listener of this.listeners) listener();
  }

  // whenFreed は、接続が1本空くたびに listener を呼ぶ。
  whenFreed(listener: () => void): void {
    this.listeners.add(listener);
  }
}

// takeAnyLock は、lockNames のどれか1つを取れるまで待ち、返すための関数を渡す。
function takeAnyLock(locks: LockManager, signal: AbortSignal): Promise<() => void> {
  signal.throwIfAborted();
  const waiting = new AbortController();
  const giveUp = () => waiting.abort(signal.reason);
  signal.addEventListener("abort", giveUp, { once: true });
  return new Promise<() => void>((resolve, reject) => {
    let taken = false;
    for (const name of lockNames) {
      locks.request(name, { signal: waiting.signal }, () => {
        // 2つ以上が同時に取れたら、2つ目からはすぐに返す。
        if (taken) return undefined;
        taken = true;
        waiting.abort();
        return new Promise<void>((release) => { resolve(release); });
      }).catch((error: unknown) => {
        if (!taken) reject(error);
      });
    }
  }).finally(() => signal.removeEventListener("abort", giveUp));
}

// downloadConnections は、このページのすべてのsshcエンジンのダウンロードが分け合う。
export const downloadConnections = new DownloadConnections();
