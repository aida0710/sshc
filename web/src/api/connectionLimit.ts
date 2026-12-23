// ブラウザは、sshcエンジンへの接続（HTTP/1.1）を6本までしか開かず、このページの要求はすべてその6本を分け合う。答えるまでに
// 長くかかる要求が6本を占めると、設定や一覧の読み取りなど、すぐ終わる要求まで後ろに並び、どの画面も止まる。長くかかる要求は
// 5本までにし、1本をいつもこのマシンのすぐ終わる要求に残す。
const maximumLongRequests = 5;
// ファイルの中身を運ぶ要求は、そのうち4本までにする。残りの1本は、ファイルを運んでいるあいだも、リモートセッションの一覧や
// 転送の進み具合に答えるためのものである。
const maximumFileRequests = maximumLongRequests - 1;
// リモートセッションへ取り次ぐ要求は、接続先が答えるまで接続を持つ。接続先が応答しないとSSHの接続が失敗するまで続くので、
// 3本までにし、そのうちファイルを運ぶ要求は2本までにする。
const maximumForwardedRequests = 3;
const maximumForwardedFileRequests = maximumForwardedRequests - 1;
// 画面に出していないエンジンにも、通知の印のためと、裏で続く転送のために要求を送る。そのエンジンが応答しなくても、画面に出して
// いるエンジンの答えが来るように、取り次ぐ要求の最後の1本は、画面に出しているエンジンに残す。
const maximumForwardedRequestsBehind = maximumForwardedRequests - 1;

const forwardedRequestPrefix = "/api/v1/engines/";

// LongRequest は、答えるまでに長くかかる要求である。engine は、取り次ぐ先のエンジンの、パスに書いた名前。このマシンのエンジンが
// 自分で答える要求では null。transfer は、1つの転送を分けて送る要求に付ける、その転送の名前。
export type LongRequest = { engine: string | null; file: boolean; transfer?: string };

// ConnectionUse は、接続を使っているか待っている1つの要求である。start は、接続を渡して待ちを終える。
type ConnectionUse = { request: LongRequest; start: () => void };

const running = new Set<ConnectionUse>();
const waiting: ConnectionUse[] = [];
let shownEngine: string | null = null;

// showForwardedEngine は、画面に出しているエンジン（null はこのマシン）を伝える。取り次ぐ要求の最後の1本は、このエンジンに残す。
export function showForwardedEngine(alias: string | null): void {
  shownEngine = alias === null ? null : encodeURIComponent(alias);
  startWaiting();
}

// longRequest は、接続の数を限る要求かを判定する。すぐ終わる要求なら null を返す。ダウンロードの管理から始めた
// ダウンロード（jobId が付く）は、始める前に自分の接続を取っている（DownloadConnections）ので、ここでは限らない。
// `/api/v1/engines`（リモートセッションの一覧）はSSHを通らない。
export function longRequest(method: string, path: string): LongRequest | null {
  const url = new URL(path, "http://engine.invalid");
  const engine = path.startsWith(forwardedRequestPrefix) ? path.slice(forwardedRequestPrefix.length).split("/")[0]! : null;
  if (/\/sftp\/[^/]+\/uploads\/[^/]+$/.test(url.pathname) && method.toUpperCase() === "PATCH") {
    return { engine, file: true, transfer: url.pathname };
  }
  if (engine === null) return null;
  // ここで判定するのは、このマシンのsshcエンジンがファイルとして取り次ぐ要求である（internal/httpserver/remote_engine_forwards.go
  // の forwardedRoutes の `file`）。
  if (!/\/sftp\/[^/]+\/(download|archive|preview|thumbnail|text)$/.test(url.pathname)) return { engine, file: false };
  return url.searchParams.has("jobId") ? null : { engine, file: true };
}

// withinConnectionLimit は、使える接続が空いてから要求を送る。待っているあいだに中止された要求は送らない。答えのヘッダーが
// 届いたら、接続が空いたとみなす。
export async function withinConnectionLimit<Answer>(
  request: LongRequest,
  signal: AbortSignal | null | undefined,
  send: () => Promise<Answer>,
): Promise<Answer> {
  const release = await takeConnection(request, signal);
  try {
    return await send();
  } finally {
    release();
  }
}

// takeConnection は、使える接続が空くのを待って取り、返すための関数を渡す。
export function takeConnection(request: LongRequest, signal: AbortSignal | null | undefined): Promise<() => void> {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const use: ConnectionUse = {
      request,
      start: () => {
        signal?.removeEventListener("abort", giveUp);
        resolve(() => {
          running.delete(use);
          startWaiting();
        });
      },
    };
    const giveUp = () => {
      waiting.splice(waiting.indexOf(use), 1);
      reject(signal?.reason as Error);
    };
    signal?.addEventListener("abort", giveUp, { once: true });
    waiting.push(use);
    startWaiting();
  });
}

function startWaiting(): void {
  for (let next = nextWaiting(); next !== undefined; next = nextWaiting()) {
    waiting.splice(waiting.indexOf(next), 1);
    running.add(next);
    next.start();
  }
}

// nextWaiting は、今の空きで送れる要求のうち、次に送るものを選ぶ。先に待ち始めたものから送るが、分けて送っている転送は、
// 送っている本数の少ないものを先にする。1つの転送が続きをいくつも並べて、ほかの転送を長く待たせないためである。
function nextWaiting(): ConnectionUse | undefined {
  let next: ConnectionUse | undefined;
  for (const candidate of waiting) {
    if (!connectionFree(candidate.request)) continue;
    if (next === undefined || runningOfTransfer(candidate.request) < runningOfTransfer(next.request)) next = candidate;
  }
  return next;
}

function connectionFree({ engine, file }: LongRequest): boolean {
  if (running.size >= maximumLongRequests) return false;
  if (file && runningCount((request) => request.file) >= maximumFileRequests) return false;
  if (engine === null) return true;
  if (runningCount(isForwarded) >= maximumForwardedRequests) return false;
  if (engine !== shownEngine && runningCount(isForwardedBehind) >= maximumForwardedRequestsBehind) return false;
  return !file || runningCount((request) => isForwarded(request) && request.file) < maximumForwardedFileRequests;
}

function isForwarded({ engine }: LongRequest): boolean {
  return engine !== null;
}

function isForwardedBehind(request: LongRequest): boolean {
  return isForwarded(request) && request.engine !== shownEngine;
}

function runningOfTransfer({ transfer }: LongRequest): number {
  return transfer === undefined ? 0 : runningCount((request) => request.transfer === transfer);
}

function runningCount(matches: (request: LongRequest) => boolean): number {
  return [...running].filter((use) => matches(use.request)).length;
}
