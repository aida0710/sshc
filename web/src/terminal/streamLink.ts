import { failureCode } from "../api/client";
import type { TerminalSessionsApi } from "../api/terminalSessions";
import { whenPageResumes } from "./pageResume";
import { openStream, type ReplayReport, type StreamHandlers, type TerminalStream } from "./stream";

// Where the browser stands with the WebSocket behind a terminal. This is
// separate from the engine-side session state, which the session reports:
// a connected session can still have a dropped link while the tab was asleep.
//
// inputMayBeLost は、つなぎ直したリンクが、切れる前か切れているあいだにユーザーが入力したものを届けられていない
// かもしれないことである。切れずに付いたリンクと、入力していないリンクには無い。
export type StreamLink =
  | { phase: "live"; inputMayBeLost?: true }
  | { phase: "connecting"; attempt: number }
  | { phase: "waiting"; attempt: number; seconds: number }
  | { phase: "stopped"; gone: boolean };

// How long to wait before reattaching the browser's WebSocket after the 1st,
// 2nd, 3rd... drop in a row. This is only the browser-to-engine link; the
// engine's own SSH reconnect keeps a separate schedule (docs/design.md).
const streamReconnectBackoffSeconds = [1, 2, 4, 8, 15];

// A link that stayed up this long counts as healthy, so its next drop starts
// the backoff from the first step instead of continuing to escalate.
export const stableStreamResetMs = 10_000;

// The waiting banner counts down in whole seconds.
const countdownTickMs = 1000;

// silenceNoticedWithinMs は、黙って止まった接続に sshc エンジンが気付いて閉じるまでに掛かる時間を、余裕を見て超える
// 値である（気付くまでの約8秒と、SSH の接続の上限の30秒）。切れるより前にこれより長く経った入力は、接続が生きている
// あいだに送ったものなので、届いている。何も返さないキーを打ったきり長く置いたターミナルで、届いていないと言わない。
export const silenceNoticedWithinMs = 60_000;

export type StreamLinkOptions = Omit<StreamHandlers, "onReplay" | "onOutput" | "onSkipped"> & {
  // parsed is to be called once xterm.js has parsed the chunk; it acknowledges
  // the chunk to the stream that delivered it.
  onOutput: (chunk: Uint8Array, parsed: () => void) => void;
  // resumed is true when the stream continues from what this view had already
  // shown, after the link was offline; false for a view that starts afresh
  // (a session shown again, a reloaded page), whose screen begins at the replay.
  onReplay: (replay: ReplayReport, resumed: boolean) => void;
  // The engine skipped output this view fell too far behind to receive.
  onSkipped: (screen?: string) => void;
  sessionId: string;
  api: Pick<TerminalSessionsApi, "terminalStreamTicket" | "streamPath">;
  // Receives every phase change so the view can show where the link stands.
  onLink: (link: StreamLink) => void;
  // Runs each time a new stream is attached, before any output arrives.
  onAttached: () => void;
};

export type StreamLinkController = {
  // Attaches now: the first time, and again when the user does not want to
  // wait out the delay or wants retrying back after stopping it.
  connect: () => void;
  stopRetrying: () => void;
  // attachAfterExit は、プログラムの終了で止まったリンクを付け直す。終了を受け取っていないリンクと、
  // すでに付け直しているリンクには何もしない。
  attachAfterExit: () => void;
  // attachIfWaiting は、次の再試行を待っているリンクを、待たずに付け直す。付いているリンク、付けている途中のリンク、
  // ユーザーが止めたリンクには何もしない。
  attachIfWaiting: () => void;
  currentStream: () => TerminalStream | null;
  // send は、打ったもの・貼り付けたものを今のストリームへ送る。最初のストリームが付く前に打ったものは、付くまで持ち、
  // 付いたら打った順に送る。届いたか分からないまま切れたら、つなぎ直したときに inputMayBeLost で伝える。
  send: (data: string) => void;
  // report と sendBinary は、プログラムへの報告（問い合わせへの答え、マウスの動き）を、send と同じ順に並べて送る。
  // 打ち直すものではないので、届かなくても伝えない。
  report: (data: string) => void;
  sendBinary: (data: string) => void;
  close: () => void;
};

// createStreamLink keeps one terminal's WebSocket attached: it resumes from
// the last byte it received and, when the link drops, waits with backoff and
// attaches again until the program exits, the session is gone or the user
// stops it. When the page comes back from being away (see whenPageResumes), a
// wait is cut short and a link that still looks live is attached afresh: after
// a sleep it may lead nowhere, and attaching again resumes from the same byte.
export function createStreamLink(options: StreamLinkOptions): StreamLinkController {
  let stream: TerminalStream | null = null;
  // replacing is a live stream being attached afresh. It takes what is typed until the new stream is
  // attached, so nothing typed in between is dropped, and is closed then.
  let replacing: TerminalStream | null = null;
  // typedBeforeAttach は、最初のストリームが付くまでに打たれたものを、打った順に持つ。ターミナルを開いてすぐ打つと、
  // チケットが届く前に字が届き、送る先がまだ無い。持つのは最初に付けに行っているあいだだけで、付いたときも
  // 付けられなかったときも null にする。つなげずに待つあいだに打ったものを、何秒もあとに付いたシェルへ送ると、
  // 古い打鍵がコマンドとして走る。
  let typedBeforeAttach: ((target: TerminalStream) => void)[] | null = [];
  // unconfirmedInputAt は、ユーザーが入力したものを最後に送った時刻。そのあとに出力が届くと null に戻す。エンジンは
  // 入力を受け取ったと答えないので、届いたかどうかは、そのあとに出力が届いたかで見る。
  let unconfirmedInputAt: number | null = null;
  // inputMayBeLost は、届いていないかもしれない入力を抱えて切れたか、送る先が無いあいだに入力されたこと。つなぎ直した
  // ときに1度だけ伝える。
  let inputMayBeLost = false;
  let closed = false;
  let stopped = false;
  // ended は、プログラムの終了を受け取ってから、次に付け直すまでのあいだ真である。
  let ended = false;
  let attempts = 0;
  // attachRequests は、付けるよう求められた回数である。チケットが届いたとき、それがいちばん新しい求めの
  // ものでなければ使わない。求めが重なっても（一覧が「接続中」を伝え、続けて再接続の操作が戻る）、付くのは
  // 1本になる。
  let attachRequests = 0;
  let attachedAt = 0;
  let countdown: ReturnType<typeof setInterval> | undefined;
  let cursor: number | undefined;

  const halted = () => closed || stopped;

  // muted holds the streams whose output is no longer wanted: a stream being replaced stops counting the
  // bytes it receives, and the new stream reads them again from the same place.
  const muted = new WeakSet<object>();

  const releaseReplaced = () => {
    const stale = replacing;
    replacing = null;
    stale?.close();
  };

  const noteLostInput = () => {
    if (unconfirmedInputAt !== null && Date.now() - unconfirmedInputAt < silenceNoticedWithinMs) inputMayBeLost = true;
    unconfirmedInputAt = null;
  };

  // releaseEnded は、新しいストリームを付ける前に、まだ持っているストリームを手放す。プログラムが終わった
  // あとのストリームは、エンジンが閉じるまで残っている。付け直したあとに、そこから出力を受け取らない。
  const releaseEnded = () => {
    if (stream === null) return;
    muted.add(stream);
    stream.close();
    stream = null;
  };

  // connect attaches a stream. quiet is for attaching afresh a link that looks live: the screen keeps
  // showing it as live meanwhile.
  const connect = (quiet = false) => {
    clearInterval(countdown);
    waiting = false;
    stopped = false;
    ended = false;
    attempts += 1;
    attachRequests += 1;
    const request = attachRequests;
    if (!quiet) options.onLink({ phase: "connecting", attempt: attempts });
    const resumeFrom = cursor;
    void options.api
      .terminalStreamTicket(options.sessionId, resumeFrom)
      .then((issued) => {
        if (halted() || request !== attachRequests) return;
        releaseEnded();
        attachedAt = Date.now();
        const attached: TerminalStream = openStream(issued.streamTicket, options.api.streamPath, {
          onReplay: (replay) => {
            if (muted.has(attached)) return;
            cursor = replay.start;
            options.onReplay(replay, resumeFrom !== undefined);
          },
          onOutput: (chunk) => {
            if (muted.has(attached)) return;
            unconfirmedInputAt = null;
            options.onOutput(chunk, () => attached.acknowledge(chunk.byteLength));
            cursor = (cursor ?? 0) + chunk.byteLength;
          },
          onSkipped: (start, screen) => {
            if (muted.has(attached)) return;
            cursor = start;
            options.onSkipped(screen);
          },
          onShellReplaced: () => {
            if (!muted.has(attached)) options.onShellReplaced();
          },
          onConversation: (watched) => {
            if (!muted.has(attached)) options.onConversation(watched);
          },
          onExit: (exit) => {
            if (muted.has(attached)) return;
            stopped = true;
            ended = true;
            options.onLink({ phase: "live" });
            options.onExit(exit);
          },
          onClose: () => {
            if (muted.has(attached)) return;
            stream = null;
            noteLostInput();
            options.onClose();
            waitAndReconnect();
          },
        });
        stream = attached;
        const typed = typedBeforeAttach ?? [];
        typedBeforeAttach = null;
        for (const deliver of typed) deliver(attached);
        releaseReplaced();
        options.onLink(inputMayBeLost ? { phase: "live", inputMayBeLost } : { phase: "live" });
        inputMayBeLost = false;
        options.onAttached();
      })
      .catch((error: unknown) => {
        if (request !== attachRequests) return;
        typedBeforeAttach = null;
        noteLostInput();
        // The stream being replaced could not be attached afresh, so it most likely leads nowhere.
        releaseReplaced();
        if (halted()) return;
        if (failureCode(error) === "terminal_session_not_found") {
          options.onLink({ phase: "stopped", gone: true });
          return;
        }
        waitAndReconnect();
      });
  };

  let waiting = false;

  const waitAndReconnect = () => {
    if (halted()) return;
    waiting = true;
    if (attachedAt !== 0 && Date.now() - attachedAt > stableStreamResetMs) attempts = 1;
    const step = Math.min(attempts - 1, streamReconnectBackoffSeconds.length - 1);
    let secondsLeft = streamReconnectBackoffSeconds[step] ?? 1;
    const nextAttempt = attempts + 1;
    options.onLink({ phase: "waiting", attempt: nextAttempt, seconds: secondsLeft });
    countdown = setInterval(() => {
      secondsLeft -= 1;
      if (secondsLeft > 0) {
        options.onLink({ phase: "waiting", attempt: nextAttempt, seconds: secondsLeft });
        return;
      }
      connect();
    }, countdownTickMs);
  };

  // A link the user stopped stays stopped, and one being attached is left to finish.
  const attachAfresh = () => {
    if (halted()) return;
    if (waiting) {
      connect();
      return;
    }
    if (stream === null) return;
    // The live stream keeps taking what is typed until the new one is attached. Replacing it on purpose
    // does not count as a drop: the next attempt is the first again.
    muted.add(stream);
    replacing = stream;
    stream = null;
    attempts = 0;
    connect(true);
  };
  const stopWatchingResumes = whenPageResumes(attachAfresh);

  // deliverOrHold は、今のストリームか、まだ無ければ最初に付くストリームへ送る。どちらも無ければ捨てて false を返す。
  const deliverOrHold = (deliver: (target: TerminalStream) => void): boolean => {
    const target = stream ?? replacing;
    if (target !== null) deliver(target);
    else if (typedBeforeAttach !== null) typedBeforeAttach.push(deliver);
    else return false;
    return true;
  };

  return {
    connect,
    stopRetrying: () => {
      stopped = true;
      waiting = false;
      clearInterval(countdown);
      options.onLink({ phase: "stopped", gone: false });
    },
    attachAfterExit: () => {
      if (ended && !closed) connect();
    },
    attachIfWaiting: () => {
      if (waiting && !halted()) connect();
    },
    currentStream: () => stream ?? replacing,
    send: (data) => {
      if (deliverOrHold((target) => target.send(data))) unconfirmedInputAt = Date.now();
      else inputMayBeLost = true;
    },
    report: (data) => { deliverOrHold((target) => target.send(data)); },
    sendBinary: (data) => { deliverOrHold((target) => target.sendBinary(data)); },
    close: () => {
      closed = true;
      typedBeforeAttach = null;
      clearInterval(countdown);
      stopWatchingResumes();
      releaseReplaced();
      stream?.close();
    },
  };
}
