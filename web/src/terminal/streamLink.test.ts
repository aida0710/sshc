import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import type { StreamHandlers, TerminalStream } from "./stream";
import { createStreamLink, silenceNoticedWithinMs, stableStreamResetMs, type StreamLink } from "./streamLink";

const streams: { handlers: StreamHandlers; stream: TerminalStream }[] = [];
vi.mock("./stream", () => ({
  openStream: (_ticket: string, _streamPath: string, handlers: StreamHandlers) => {
    const stream: TerminalStream = { send: vi.fn(), sendBinary: vi.fn(), resize: vi.fn(), acknowledge: vi.fn(), reportShown: vi.fn(), watchConversation: vi.fn(), close: vi.fn() };
    streams.push({ handlers, stream });
    return stream;
  },
}));

type TicketIssuer = (id: string, cursor?: number) => Promise<{ streamTicket: string }>;

// Every link watches the page for resumes until it is closed, so each test's links are closed after it.
const started: { close: () => void }[] = [];

function startLink(terminalStreamTicket: TicketIssuer = async () => ({ streamTicket: "one-time" })) {
  const links: StreamLink[] = [];
  const ticket = vi.fn(terminalStreamTicket);
  const onExit = vi.fn();
  const onOutput = vi.fn();
  const onClose = vi.fn();
  const onReplay = vi.fn();
  const onSkipped = vi.fn();
  const controller = createStreamLink({
    sessionId: "a",
    api: { streamPath: "/terminal/stream", terminalStreamTicket: ticket },
    onLink: (link) => links.push(link),
    onAttached: vi.fn(),
    onReplay,
    onOutput,
    onSkipped,
    onExit,
    onShellReplaced: vi.fn(),
    onConversation: vi.fn(),
    onClose,
  });
  controller.connect();
  started.push(controller);
  return { controller, links, ticket, onExit, onOutput, onClose, onReplay, onSkipped };
}

function lastLink(links: StreamLink[]): StreamLink | undefined {
  return links[links.length - 1];
}

// Seconds shown when each wait began, in order.
function waitsStarted(links: StreamLink[]): number[] {
  return links.flatMap((link, index) => {
    if (link.phase !== "waiting") return [];
    const previous = links[index - 1];
    return previous?.phase === "waiting" ? [] : [link.seconds];
  });
}

beforeEach(() => {
  streams.length = 0;
  vi.useFakeTimers();
});

afterEach(() => {
  for (const controller of started.splice(0)) controller.close();
  vi.useRealTimers();
});

describe("createStreamLink", () => {
  it("waits 1, 2, 4, 8 and then 15 seconds between attempts while attaching keeps failing", async () => {
    const { links, ticket } = startLink(async () => {
      throw new Error("offline");
    });

    await vi.advanceTimersByTimeAsync((1 + 2 + 4 + 8 + 15 + 15) * 1000);

    expect(waitsStarted(links)).toEqual([1, 2, 4, 8, 15, 15, 15]);
    expect(ticket).toHaveBeenCalledTimes(7);
  });

  it("counts down each second and names the attempt it is waiting for", async () => {
    const { links } = startLink(async () => {
      throw new Error("offline");
    });
    await vi.advanceTimersByTimeAsync(1000);

    links.length = 0;
    await vi.advanceTimersByTimeAsync(1000);

    expect(links).toEqual([{ phase: "waiting", attempt: 3, seconds: 1 }]);
  });

  it("keeps escalating the wait when a link drops soon after attaching", async () => {
    const { links } = startLink();
    await vi.advanceTimersByTimeAsync(0);

    streams[0]!.handlers.onClose();
    await vi.advanceTimersByTimeAsync(1000);
    streams[1]!.handlers.onClose();

    expect(waitsStarted(links)).toEqual([1, 2]);
  });

  it("starts the wait over from 1 second after a link that stayed up past the stable period", async () => {
    const { links } = startLink();
    await vi.advanceTimersByTimeAsync(0);
    streams[0]!.handlers.onClose();
    await vi.advanceTimersByTimeAsync(1000);

    await vi.advanceTimersByTimeAsync(stableStreamResetMs + 1);
    streams[1]!.handlers.onClose();

    expect(waitsStarted(links)).toEqual([1, 1]);
  });

  it("resumes from the byte after the last output it received", async () => {
    const { ticket } = startLink();
    await vi.advanceTimersByTimeAsync(0);

    streams[0]!.handlers.onReplay({ start: 100, next: 100, end: 100, truncated: false });
    streams[0]!.handlers.onOutput(new TextEncoder().encode("hello"));
    streams[0]!.handlers.onClose();
    await vi.advanceTimersByTimeAsync(1000);

    expect(ticket).toHaveBeenLastCalledWith("a", 105);
  });

  it("resumes after skipped output from where the engine went on, not from the bytes it never sent", async () => {
    const { ticket, onSkipped } = startLink();
    await vi.advanceTimersByTimeAsync(0);

    streams[0]!.handlers.onReplay({ start: 100, next: 100, end: 100, truncated: false });
    streams[0]!.handlers.onOutput(new TextEncoder().encode("hello"));
    streams[0]!.handlers.onSkipped(5000);
    streams[0]!.handlers.onOutput(new TextEncoder().encode("tail"));
    streams[0]!.handlers.onClose();
    await vi.advanceTimersByTimeAsync(1000);

    expect(onSkipped).toHaveBeenCalledOnce();
    expect(ticket).toHaveBeenLastCalledWith("a", 5004);
  });

  it("tells a replay that continues after an offline link from the first replay of a view", async () => {
    const { onReplay } = startLink();
    await vi.advanceTimersByTimeAsync(0);
    streams[0]!.handlers.onReplay({ start: 0, next: 0, end: 0, truncated: false });
    streams[0]!.handlers.onClose();
    await vi.advanceTimersByTimeAsync(1000);
    streams[1]!.handlers.onReplay({ start: 0, next: 0, end: 0, truncated: true });

    expect(onReplay.mock.calls.map(([, resumed]) => resumed)).toEqual([false, true]);
  });

  it("acknowledges a parsed chunk to the stream that delivered it", async () => {
    const { onOutput } = startLink();
    await vi.advanceTimersByTimeAsync(0);
    streams[0]!.handlers.onOutput(new TextEncoder().encode("hello"));
    streams[0]!.handlers.onClose();
    await vi.advanceTimersByTimeAsync(1000);

    const [, parsed] = onOutput.mock.calls[0] as [Uint8Array, () => void];
    parsed();

    expect(streams[0]!.stream.acknowledge).toHaveBeenCalledWith(5);
    expect(streams[1]!.stream.acknowledge).not.toHaveBeenCalled();
  });

  it("stops retrying on request and attaches again only when asked", async () => {
    const { controller, links, ticket } = startLink();
    await vi.advanceTimersByTimeAsync(0);
    streams[0]!.handlers.onClose();

    controller.stopRetrying();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(lastLink(links)).toEqual({ phase: "stopped", gone: false });
    expect(ticket).toHaveBeenCalledTimes(1);

    controller.connect();
    await vi.advanceTimersByTimeAsync(0);
    expect(ticket).toHaveBeenCalledTimes(2);
    expect(lastLink(links)).toEqual({ phase: "live" });
  });

  it("reports a session that no longer exists as gone and does not retry", async () => {
    const { links, ticket } = startLink(async () => {
      throw new ApiError("terminal_session_not_found", 404, null);
    });

    await vi.advanceTimersByTimeAsync(60_000);

    expect(lastLink(links)).toEqual({ phase: "stopped", gone: true });
    expect(ticket).toHaveBeenCalledTimes(1);
  });

  it("does not retry after the program exited", async () => {
    const { links, ticket, onExit } = startLink();
    await vi.advanceTimersByTimeAsync(0);

    streams[0]!.handlers.onExit({ code: 0, signal: "" });
    streams[0]!.handlers.onClose();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(onExit).toHaveBeenCalledOnce();
    expect(lastLink(links)).toEqual({ phase: "live" });
    expect(ticket).toHaveBeenCalledTimes(1);
  });

  it("attaches again after the program exited when asked to, and only once", async () => {
    const { controller, ticket } = startLink();
    await vi.advanceTimersByTimeAsync(0);
    streams[0]!.handlers.onExit({ code: 255, signal: "" });
    streams[0]!.handlers.onClose();

    controller.attachAfterExit();
    controller.attachAfterExit();
    await vi.advanceTimersByTimeAsync(0);

    expect(ticket).toHaveBeenCalledTimes(2);
  });

  it("keeps one stream when a reconnect here and the list both ask to attach after an exit", async () => {
    const { controller, ticket, onOutput } = startLink();
    await vi.advanceTimersByTimeAsync(0);
    streams[0]!.handlers.onExit({ code: 255, signal: "" });
    streams[0]!.handlers.onClose();

    // 一覧が「接続中」を先に伝え、そのあとに、ここで押した再接続が戻る。
    controller.attachAfterExit();
    controller.connect();
    await vi.advanceTimersByTimeAsync(0);

    const attached = streams.slice(1);
    expect(ticket).toHaveBeenCalledTimes(3);
    expect(attached).toHaveLength(1);
    attached[0]!.handlers.onOutput(new Uint8Array([104, 105]));
    expect(onOutput).toHaveBeenCalledOnce();
  });

  it("lets go of the stream it had when it is asked to attach again", async () => {
    const { controller, onOutput } = startLink();
    await vi.advanceTimersByTimeAsync(0);
    streams[0]!.handlers.onExit({ code: 255, signal: "" });

    controller.connect();
    await vi.advanceTimersByTimeAsync(0);

    expect(streams[0]!.stream.close).toHaveBeenCalledOnce();
    streams[0]!.handlers.onOutput(new Uint8Array([104, 105]));
    expect(onOutput).not.toHaveBeenCalled();
  });

  it("leaves a link whose program is still running as it is when asked to attach after an exit", async () => {
    const { controller, ticket } = startLink();
    await vi.advanceTimersByTimeAsync(0);

    controller.attachAfterExit();
    await vi.advanceTimersByTimeAsync(0);

    expect(ticket).toHaveBeenCalledTimes(1);
  });

  it("次の再試行を待っているリンクは、頼まれると待たずに付け直す", async () => {
    const { controller, links, ticket } = startLink();
    await vi.advanceTimersByTimeAsync(0);
    streams[0]!.handlers.onClose();

    controller.attachIfWaiting();
    await vi.advanceTimersByTimeAsync(0);

    expect(ticket).toHaveBeenCalledTimes(2);
    expect(lastLink(links)).toEqual({ phase: "live" });
  });

  it("付いているリンクと、ユーザーが止めたリンクは、待っているリンクの付け直しを頼まれても変わらない", async () => {
    const { controller, links, ticket } = startLink();
    await vi.advanceTimersByTimeAsync(0);
    controller.attachIfWaiting();
    streams[0]!.handlers.onClose();
    controller.stopRetrying();
    controller.attachIfWaiting();
    await vi.advanceTimersByTimeAsync(0);

    expect(ticket).toHaveBeenCalledTimes(1);
    expect(lastLink(links)).toEqual({ phase: "stopped", gone: false });
  });

  it("attaches at once when the page comes back from the back-forward cache instead of waiting out the delay", async () => {
    const { links, ticket } = startLink();
    await vi.advanceTimersByTimeAsync(0);
    streams[0]!.handlers.onClose();
    expect(lastLink(links)).toMatchObject({ phase: "waiting" });

    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    await vi.advanceTimersByTimeAsync(0);

    expect(ticket).toHaveBeenCalledTimes(2);
    expect(lastLink(links)).toEqual({ phase: "live" });
  });

  it("attaches at once when the network comes back", async () => {
    let online = false;
    const { ticket } = startLink(async () => {
      if (!online) throw new Error("offline");
      return { streamTicket: "one-time" };
    });
    await vi.advanceTimersByTimeAsync(0);

    online = true;
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(0);

    expect(ticket).toHaveBeenCalledTimes(2);
    expect(streams).toHaveLength(1);
  });

  it("attaches a live link afresh when the network comes back, since the old one may lead nowhere", async () => {
    const { links, ticket } = startLink();
    await vi.advanceTimersByTimeAsync(0);
    const first = streams[0]!;

    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(0);

    expect(first.stream.close).toHaveBeenCalledOnce();
    expect(ticket).toHaveBeenCalledTimes(2);
    expect(streams).toHaveLength(2);
    expect(links).toContainEqual({ phase: "connecting", attempt: 1 });
    expect(lastLink(links)).toEqual({ phase: "live" });
  });

  it("keeps typing into the live stream while it is attached afresh, and reads what it missed from the new one", async () => {
    let issue: (value: { streamTicket: string }) => void = () => {};
    const tickets = [Promise.resolve({ streamTicket: "first" }), new Promise<{ streamTicket: string }>((resolve) => { issue = resolve; })];
    const { controller, links, onOutput, onClose } = startLink(() => tickets.shift()!);
    await vi.advanceTimersByTimeAsync(0);
    const first = streams[0]!;
    first.handlers.onOutput(new Uint8Array([1, 2, 3]));
    const linksBefore = links.length;

    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(0);

    // Until the new stream is attached, the old one takes input and the screen keeps showing it live.
    expect(controller.currentStream()).toBe(first.stream);
    expect(links.slice(linksBefore)).toEqual([]);
    // What the old stream receives now is read again from the new one, so it is not shown twice.
    first.handlers.onOutput(new Uint8Array([4]));
    expect(onOutput).toHaveBeenCalledTimes(1);

    issue({ streamTicket: "second" });
    await vi.advanceTimersByTimeAsync(0);

    expect(controller.currentStream()).toBe(streams[1]!.stream);
    expect(first.stream.close).toHaveBeenCalledOnce();
    first.handlers.onClose();
    expect(onClose).not.toHaveBeenCalled();
  });

  // ターミナルを開いてすぐ打つと、チケットが届いて最初のストリームが付く前に字が届く（負荷の高いマシンで、打った最初の
  // 字が消えていた）。
  it("keeps what is typed before the first stream is attached, and sends it to that stream in order", async () => {
    let issue: (value: { streamTicket: string }) => void = () => {};
    const { controller } = startLink(() => new Promise((resolve) => { issue = resolve; }));

    controller.send("e");
    controller.sendBinary("\u001b[M !!");
    controller.send("xit\r");
    issue({ streamTicket: "first" });
    await vi.advanceTimersByTimeAsync(0);

    const attached = streams[0]!.stream;
    expect(vi.mocked(attached.send).mock.calls).toEqual([["e"], ["xit\r"]]);
    expect(attached.sendBinary).toHaveBeenCalledWith("\u001b[M !!");
    expect(vi.mocked(attached.send).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(attached.sendBinary).mock.invocationCallOrder[0]!);
    expect(vi.mocked(attached.sendBinary).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(attached.send).mock.invocationCallOrder[1]!);
  });

  // つなげずに待つあいだに打ったものを、何秒もあとに付いたシェルへ送ると、古い打鍵がコマンドとして走る。
  it("drops what was typed before the first stream when that first attach fails", async () => {
    const tickets = [Promise.reject(new Error("offline")), Promise.resolve({ streamTicket: "second" })];
    const { controller } = startLink(() => tickets.shift()!);

    controller.send("rm -rf build\r");
    await vi.advanceTimersByTimeAsync(1000);

    expect(streams[0]!.stream.send).not.toHaveBeenCalled();
  });

  // reattachedAfter は、つながっているリンクに before をしてから切り、つなぎ直した直後のリンクを返す。
  async function reattachedAfter(before: (controller: ReturnType<typeof createStreamLink>, stream: StreamHandlers) => void) {
    const { controller, links } = startLink();
    await vi.advanceTimersByTimeAsync(0);
    before(controller, streams[0]!.handlers);
    streams[0]!.handlers.onClose();
    await vi.advanceTimersByTimeAsync(1000);
    expect(streams).toHaveLength(2);
    return { controller, links, reattached: lastLink(links) };
  }

  it("打ったあと何も届かないまま切れたら、つなぎ直したときに、届いていない入力があるかもしれないと伝える", async () => {
    const { reattached } = await reattachedAfter((controller) => controller.send("long instructions"));
    expect(reattached).toEqual({ phase: "live", inputMayBeLost: true });
  });

  it("打ったあとに出力が届いてから切れたら、入力のことは伝えない", async () => {
    const { reattached } = await reattachedAfter((controller, stream) => {
      controller.send("ls");
      stream.onOutput(new Uint8Array([108, 115]));
    });
    expect(reattached).toEqual({ phase: "live" });
  });

  it("プログラムへの報告（問い合わせへの答え、マウスの動き）だけを送って切れたら、入力のことは伝えない", async () => {
    const { reattached } = await reattachedAfter((controller) => {
      controller.report("\u001b[?62;22c");
      controller.sendBinary("\u001b[M !!");
    });
    expect(reattached).toEqual({ phase: "live" });
  });

  it("切れているあいだに打ったものは送らず、つなぎ直したときに、届いていない入力があるかもしれないと伝える", async () => {
    const { controller, links } = startLink();
    await vi.advanceTimersByTimeAsync(0);
    streams[0]!.handlers.onClose();
    controller.send("lost");
    await vi.advanceTimersByTimeAsync(1000);
    expect(streams[1]!.stream.send).not.toHaveBeenCalled();
    expect(lastLink(links)).toEqual({ phase: "live", inputMayBeLost: true });
  });

  it("打って何も返らないまま長く置いたあとに切れたら、入力のことは伝えない", async () => {
    const { controller, links } = startLink();
    await vi.advanceTimersByTimeAsync(0);
    controller.send("\u001b");
    await vi.advanceTimersByTimeAsync(silenceNoticedWithinMs);
    streams[0]!.handlers.onClose();
    await vi.advanceTimersByTimeAsync(1000);
    expect(lastLink(links)).toEqual({ phase: "live" });
  });

  it("一度伝えたら、次に何も打たずに切れたときは伝えない", async () => {
    const { links } = await reattachedAfter((controller) => controller.send("long instructions"));
    streams[1]!.handlers.onClose();
    await vi.advanceTimersByTimeAsync(2000);
    expect(streams).toHaveLength(3);
    expect(lastLink(links)).toEqual({ phase: "live" });
  });

  it("sends what is typed straight to the attached stream", async () => {
    const { controller } = startLink();
    await vi.advanceTimersByTimeAsync(0);

    controller.send("ls\r");

    expect(streams[0]!.stream.send).toHaveBeenCalledWith("ls\r");
  });

  it("keeps a stopped link stopped when the page or the network comes back", async () => {
    const { controller, ticket } = startLink(async () => {
      throw new Error("offline");
    });
    await vi.advanceTimersByTimeAsync(0);
    controller.stopRetrying();

    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(0);

    expect(ticket).toHaveBeenCalledTimes(1);
  });

  it("does not attach again for a page shown for the first time", async () => {
    const { ticket } = startLink(async () => {
      throw new Error("offline");
    });
    await vi.advanceTimersByTimeAsync(0);

    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false }));
    await vi.advanceTimersByTimeAsync(0);

    expect(ticket).toHaveBeenCalledTimes(1);
  });

  it("closes the stream and abandons a pending wait when closed", async () => {
    const { controller, ticket } = startLink();
    await vi.advanceTimersByTimeAsync(0);
    const first = streams[0]!;

    controller.close();
    first.handlers.onClose();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(first.stream.close).toHaveBeenCalledOnce();
    expect(ticket).toHaveBeenCalledTimes(1);
  });
});
