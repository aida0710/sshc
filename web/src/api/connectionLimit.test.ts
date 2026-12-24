import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { longRequest, showForwardedEngine, takeConnection, withinConnectionLimit, type LongRequest } from "./connectionLimit";

const listOf = (engine: string): LongRequest => ({ engine, file: false });
const forwarded = listOf("r100");
const forwardedFile = { engine: "r100", file: true };

// A request held open by a host that does not answer, until the test lets it end.
function heldRequest() {
  let finish = () => {};
  const finished = new Promise<void>((resolve) => { finish = resolve; });
  return { send: () => finished, finish };
}

// Lets promises that are already due run.
const settle = () => new Promise((resolve) => setTimeout(resolve));

beforeEach(() => showForwardedEngine("r100"));
afterEach(() => showForwardedEngine(null));

describe("withinConnectionLimit", () => {
  it("leaves the browser's other connections to this machine's requests while a host does not answer", async () => {
    const held = [heldRequest(), heldRequest(), heldRequest()];
    const answers = held.map((request) => withinConnectionLimit(forwarded, undefined, request.send));

    let sent = false;
    const waiting = withinConnectionLimit(forwarded, undefined, async () => { sent = true; });
    await settle();
    expect(sent).toBe(false);

    held[0]!.finish();
    await settle();
    expect(sent).toBe(true);

    held[1]!.finish();
    held[2]!.finish();
    await Promise.all([...answers, waiting]);
  });

  it("never sends a request aborted while it waits", async () => {
    const held = [heldRequest(), heldRequest(), heldRequest()];
    const answers = held.map((request) => withinConnectionLimit(forwarded, undefined, request.send));
    const leaving = new AbortController();

    let sent = false;
    const waiting = withinConnectionLimit(forwarded, leaving.signal, async () => { sent = true; });
    leaving.abort();
    await expect(waiting).rejects.toBeDefined();

    held.forEach((request) => request.finish());
    await Promise.all(answers);
    await settle();
    expect(sent).toBe(false);
  });

  it("gives the connection back when a request fails", async () => {
    await expect(withinConnectionLimit(forwarded, undefined, () => Promise.reject(new Error("no answer")))).rejects.toThrow("no answer");
    const held = [heldRequest(), heldRequest()];
    const answers = held.map((request) => withinConnectionLimit(forwarded, undefined, request.send));
    let sent = false;
    await withinConnectionLimit(forwarded, undefined, async () => { sent = true; });
    expect(sent).toBe(true);
    held.forEach((request) => request.finish());
    await Promise.all(answers);
  });
});

describe("画面に出していないエンジンへの要求", () => {
  it("答えを待ち続けていても、画面に出しているエンジンの要求は待たずに送る", async () => {
    const held = [heldRequest(), heldRequest(), heldRequest()];
    const behind = held.map((request, index) => withinConnectionLimit(listOf(index === 0 ? "pelican" : "mirage"), undefined, request.send));

    let listed = false;
    const shown = withinConnectionLimit(listOf("r100"), undefined, async () => { listed = true; });
    await settle();
    expect(listed).toBe(true);

    held.forEach((request) => request.finish());
    await Promise.all([...behind, shown]);
  });

  it("画面に出すエンジンに選ぶと、待たせていた要求を送る", async () => {
    const held = [heldRequest(), heldRequest()];
    const behind = held.map((request) => withinConnectionLimit(listOf("pelican"), undefined, request.send));
    let listed = false;
    const chosen = withinConnectionLimit(listOf("mirage"), undefined, async () => { listed = true; });
    await settle();
    expect(listed).toBe(false);

    showForwardedEngine("mirage");
    await settle();
    expect(listed).toBe(true);

    held.forEach((request) => request.finish());
    await Promise.all([...behind, chosen]);
  });
});

describe("requests that carry a file", () => {
  it("leave one forwarded connection to the short requests, however many parts of a file are waiting", async () => {
    const parts = [heldRequest(), heldRequest(), heldRequest(), heldRequest()];
    const uploads = parts.map((part) => withinConnectionLimit(forwardedFile, undefined, part.send));

    let listed = false;
    const list = withinConnectionLimit(forwarded, undefined, async () => { listed = true; });
    await settle();
    expect(listed).toBe(true);

    parts.forEach((part) => part.finish());
    await Promise.all([...uploads, list]);
  });

  it("go on one after another as the parts before them end", async () => {
    const sent: number[] = [];
    const parts = [0, 1, 2].map((index) => {
      const held = heldRequest();
      return { finish: held.finish, answer: withinConnectionLimit(forwardedFile, undefined, () => { sent.push(index); return held.send(); }) };
    });
    await settle();
    expect(sent).toEqual([0, 1]);

    parts[0]!.finish();
    await settle();
    expect(sent).toEqual([0, 1, 2]);

    parts[1]!.finish();
    parts[2]!.finish();
    await Promise.all(parts.map((part) => part.answer));
  });

  it("take turns between the transfers, so one with many parts does not keep the others waiting", async () => {
    const sent: string[] = [];
    const part = (transfer: string, name: string) => {
      const held = heldRequest();
      return { finish: held.finish, answer: withinConnectionLimit({ engine: null, file: true, transfer }, undefined, () => { sent.push(name); return held.send(); }) };
    };
    const first = ["a1", "a2", "a3", "a4", "a5", "a6"].map((name) => part("a", name));
    const second = ["b1", "b2"].map((name) => part("b", name));
    await settle();
    expect(sent).toEqual(["a1", "a2", "a3", "a4"]);

    first[0]!.finish();
    await settle();
    expect(sent).toEqual(["a1", "a2", "a3", "a4", "b1"]);

    [...first, ...second].forEach((held) => held.finish());
    await Promise.all([...first, ...second].map((held) => held.answer));
  });
});

describe("リモートセッションの画像", () => {
  const imageRequests = [
    longRequest("GET", "/api/v1/engines/r100/terminal/sessions/s1/conversation/images/i1"),
    longRequest("GET", "/api/v1/engines/r100/terminal/sessions/s1/conversation/images/i2"),
    longRequest("GET", "/api/v1/engines/r100/terminal/backgrounds/dunes.png"),
  ] as LongRequest[];

  it("画像をいくつ待っていても、リモートセッションの一覧は待たずに送る", async () => {
    const held = imageRequests.map(() => heldRequest());
    const images = held.map((request, index) => withinConnectionLimit(imageRequests[index]!, undefined, request.send));

    let listed = false;
    const list = withinConnectionLimit(forwarded, undefined, async () => { listed = true; });
    await settle();
    expect(listed).toBe(true);

    held.forEach((request) => request.finish());
    await Promise.all([...images, list]);
  });

  it("ダウンロードとアップロードがファイルの本数を使い切っていても、画像は待たずに送る", async () => {
    const ended: (() => void)[] = [];
    for (let index = 0; index < 3; index += 1) ended.push(await takeConnection({ engine: null, file: true }, undefined));
    const parts = [heldRequest(), heldRequest()];
    const uploads = parts.map((part) => withinConnectionLimit({ engine: null, file: true, transfer: "a" }, undefined, part.send));

    let shown = false;
    const image = withinConnectionLimit(imageRequests[0]!, undefined, async () => { shown = true; });
    await settle();
    expect(shown).toBe(true);

    ended.forEach((release) => release());
    parts.forEach((part) => part.finish());
    await Promise.all([...uploads, image]);
  });
});

describe("the last connection", () => {
  it("stays free for a short request while downloads, upload parts and a silent host hold the others", async () => {
    const ended: (() => void)[] = [];
    for (let index = 0; index < 3; index += 1) ended.push(await takeConnection({ engine: null, file: true }, undefined));
    const parts = [heldRequest(), heldRequest()];
    const silent = [heldRequest(), heldRequest()];
    const sent: string[] = [];
    const answers = [
      ...parts.map((held, index) => withinConnectionLimit({ engine: null, file: true, transfer: "a" }, undefined, () => { sent.push(`part${index}`); return held.send(); })),
      ...silent.map((held, index) => withinConnectionLimit(forwarded, undefined, () => { sent.push(`silent${index}`); return held.send(); })),
    ];
    await settle();
    // 6本のうち、ダウンロードが3本、アップロードが1本、取り次ぐ要求が1本を使う。
    expect(sent).toEqual(["part0", "silent0"]);

    ended.forEach((release) => release());
    await settle();
    expect(sent).toEqual(["part0", "silent0", "silent1", "part1"]);
    [...parts, ...silent].forEach((held) => held.finish());
    await Promise.all(answers);
  });
});

describe("longRequest", () => {
  it("limits an upload's parts, to this machine and across SSH, by the transfer they belong to", () => {
    expect(longRequest("PATCH", "/api/v1/sftp/web/uploads/u1?path=%2Fsrv%2Fa.bin&offset=0"))
      .toEqual({ engine: null, file: true, transfer: "/api/v1/sftp/web/uploads/u1" });
    expect(longRequest("PATCH", "/api/v1/engines/r100/sftp/web/uploads/u1?path=%2Fsrv%2Fa.bin&offset=0"))
      .toEqual({ engine: "r100", file: true, transfer: "/api/v1/engines/r100/sftp/web/uploads/u1" });
    expect(longRequest("POST", "/api/v1/sftp/web/uploads/u1")).toBeNull();
  });

  it("limits what crosses SSH, and tells what is read from a file from the lists and the plans", () => {
    expect(longRequest("GET", "/api/v1/engines/r100/sftp/web/download?path=%2Fsrv%2Fa.bin")).toEqual(forwardedFile);
    expect(longRequest("GET", "/api/v1/engines/r100/sftp/local/thumbnail?path=%2Fhome%2Fa.png")).toEqual(forwardedFile);
    expect(longRequest("POST", "/api/v1/engines/r100/sftp/web/uploads/u1")).toEqual(forwarded);
    expect(longRequest("GET", "/api/v1/engines/r100/sftp/web/entries?path=%2Fsrv")).toEqual(forwarded);
    expect(longRequest("GET", "/api/v1/engines/r100/sftp/transfers")).toEqual(forwarded);
    expect(longRequest("GET", "/api/v1/engines/r100/terminal/sessions")).toEqual(forwarded);
  });

  it("チャットの画像と背景の画像を、リモートセッションのファイルとして数える", () => {
    const image = { engine: "r100", file: true, image: true };
    expect(longRequest("GET", "/api/v1/engines/r100/terminal/sessions/s1/conversation/images/i1")).toEqual(image);
    expect(longRequest("POST", "/api/v1/engines/r100/terminal/sessions/s1/conversation/images")).toEqual(image);
    expect(longRequest("GET", "/api/v1/engines/r100/terminal/backgrounds/dunes.png")).toEqual(image);
    expect(longRequest("POST", "/api/v1/engines/r100/terminal/backgrounds?name=dunes.png")).toEqual(image);
  });

  it("画像の一覧と名前の変更は、ファイルとして数えない", () => {
    expect(longRequest("GET", "/api/v1/engines/r100/terminal/backgrounds")).toEqual(forwarded);
    expect(longRequest("PATCH", "/api/v1/engines/r100/terminal/backgrounds/dunes.png")).toEqual(forwarded);
  });

  it("does not limit this machine's own requests, nor the list of run targets, which says how the connection is going", () => {
    expect(longRequest("GET", "/api/v1/engines")).toBeNull();
    expect(longRequest("GET", "/api/v1/terminal/sessions")).toBeNull();
    expect(longRequest("GET", "/api/v1/sftp/web/text?path=%2Fsrv%2Fa.txt")).toBeNull();
    expect(longRequest("GET", "/api/v1/terminal/backgrounds/dunes.png")).toBeNull();
  });

  it("lets a queued download through, which took its connection before it started", () => {
    expect(longRequest("GET", "/api/v1/engines/r100/sftp/web/download?path=%2Fsrv%2Fa.bin&jobId=j1&relay=true")).toBeNull();
    expect(longRequest("GET", "/api/v1/engines/r100/sftp/web/archive?path=%2Fsrv&jobId=j1")).toBeNull();
  });
});
