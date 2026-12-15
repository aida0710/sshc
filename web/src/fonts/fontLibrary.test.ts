import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import type { DownloadableFont, FontsApi } from "../api/fonts";
import { createFontLibrary } from "./fontLibrary";

const firaCode: DownloadableFont = {
  name: "fira-code", label: "Fira Code", use: "terminal", status: "absent", bytes: 1000, receivedBytes: 0,
  faces: [{ digest: "a".repeat(64), weight: "300 700", italic: false }],
};

function fakeApi(statuses: DownloadableFont["status"][]) {
  let next = 0;
  const listed = () => {
    const status = statuses[Math.min(next++, statuses.length - 1)]!;
    return Promise.resolve([{ ...firaCode, status }]);
  };
  return {
    fonts: vi.fn(listed),
    download: vi.fn(listed),
    remove: vi.fn(() => Promise.resolve([{ ...firaCode, status: "absent" as const }])),
    file: vi.fn(() => Promise.resolve(new ArrayBuffer(8))),
  } satisfies FontsApi;
}

// registered は、document.fonts の代わり。登録されたフォントの名前を覚える。
function fakeFontSet() {
  const registered = new Set<{ family: string }>();
  return { registered, set: { add: (face: { family: string }) => registered.add(face), delete: (face: { family: string }) => registered.delete(face) } as unknown as FontFaceSet };
}

const familiesIn = (registered: Set<{ family: string }>) => [...registered].map((face) => face.family);

beforeEach(() => {
  vi.stubGlobal("FontFace", class {
    constructor(readonly family: string) {}
    load() { return Promise.resolve(this); }
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("フォントの一覧と登録", () => {
  it("一覧を読むだけでは、ダウンロードもファイルの読み込みもしない", async () => {
    const api = fakeApi(["downloaded"]);
    const { set, registered } = fakeFontSet();
    await createFontLibrary(api, () => set).refresh();
    expect(api.download).not.toHaveBeenCalled();
    expect(api.file).not.toHaveBeenCalled();
    expect(registered.size).toBe(0);
  });

  it("描くことになったフォントがこのマシンに無くても、自動ではダウンロードしない", async () => {
    const api = fakeApi(["absent"]);
    const { set } = fakeFontSet();
    const library = createFontLibrary(api, () => set);
    await library.prepare("fira-code");
    expect(api.download).not.toHaveBeenCalled();
    expect(library.snapshot().drawable.has("fira-code")).toBe(false);
  });

  it("このマシンにあるフォントを描くことになると、登録して描けるようにする", async () => {
    const { set, registered } = fakeFontSet();
    const library = createFontLibrary(fakeApi(["downloaded"]), () => set);
    await library.prepare("fira-code");
    expect(familiesIn(registered)).toEqual(["sshc fira-code"]);
    expect(library.snapshot().drawable.has("fira-code")).toBe(true);
  });

  it("選んであるフォントのダウンロードが終わると、選び直さなくても描けるようになる", async () => {
    vi.useFakeTimers();
    const { set } = fakeFontSet();
    const library = createFontLibrary(fakeApi(["absent", "downloading", "downloaded"]), () => set);
    await library.prepare("fira-code");
    await library.download("fira-code");
    expect(library.snapshot().fonts?.[0]?.status).toBe("downloading");
    await vi.runAllTimersAsync();
    expect(library.snapshot().fonts?.[0]?.status).toBe("downloaded");
    expect(library.snapshot().drawable.has("fira-code")).toBe(true);
  });

  it("進み具合を1回読めなくても、読み直しを続けてダウンロードの終わりを知る", async () => {
    vi.useFakeTimers();
    const api = fakeApi(["downloading", "downloaded"]);
    const library = createFontLibrary(api, () => fakeFontSet().set);
    await library.download("fira-code");
    api.fonts.mockRejectedValueOnce(new Error("the engine did not answer"));
    await vi.runAllTimersAsync();
    expect(library.snapshot().fonts?.[0]?.status).toBe("downloaded");
  });

  it("一覧を読めないうちに描くことになったフォントも、あとで読めたら描けるようになる", async () => {
    vi.useFakeTimers();
    const api = fakeApi(["downloaded"]);
    api.fonts.mockRejectedValueOnce(new Error("the engine did not answer"));
    const library = createFontLibrary(api, () => fakeFontSet().set);
    await library.prepare("fira-code");
    expect(library.snapshot().drawable.has("fira-code")).toBe(false);
    await vi.runAllTimersAsync();
    expect(library.snapshot().drawable.has("fira-code")).toBe(true);
  });

  it("フォントのファイルを1回読めなくても、あとで読めたら描けるようになる", async () => {
    vi.useFakeTimers();
    const api = fakeApi(["downloaded"]);
    api.file.mockRejectedValueOnce(new Error("the engine did not answer"));
    const library = createFontLibrary(api, () => fakeFontSet().set);
    await library.prepare("fira-code");
    expect(library.snapshot().drawable.has("fira-code")).toBe(false);
    await vi.runAllTimersAsync();
    expect(library.snapshot().drawable.has("fira-code")).toBe(true);
  });

  it("エンジンが一覧かファイルを断ったときは、読み直しを繰り返さない", async () => {
    vi.useFakeTimers();
    const refusal = new ApiError("vault_locked", 423, null);
    const refusedList = fakeApi(["downloaded"]);
    refusedList.fonts.mockRejectedValue(refusal);
    await createFontLibrary(refusedList, () => fakeFontSet().set).prepare("fira-code");
    const refusedFile = fakeApi(["downloaded"]);
    refusedFile.file.mockRejectedValue(refusal);
    await createFontLibrary(refusedFile, () => fakeFontSet().set).prepare("fira-code");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(refusedList.fonts).toHaveBeenCalledTimes(1);
    expect(refusedFile.file).toHaveBeenCalledTimes(1);
  });

  it("ブラウザが描けないファイルは、読み直しを繰り返さない", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("FontFace", class { load() { return Promise.reject(new Error("not a font")); } });
    const api = fakeApi(["downloaded"]);
    const library = createFontLibrary(api, () => fakeFontSet().set);
    await library.prepare("fira-code");
    await vi.runAllTimersAsync();
    await library.refresh();
    expect(api.file).toHaveBeenCalledTimes(1);
  });

  it("フォントを削除すると、ブラウザの登録も外す", async () => {
    const { set, registered } = fakeFontSet();
    const library = createFontLibrary(fakeApi(["downloaded"]), () => set);
    await library.prepare("fira-code");
    await library.remove("fira-code");
    await vi.waitFor(() => expect(registered.size).toBe(0));
    expect(library.snapshot().drawable.has("fira-code")).toBe(false);
  });

  it("読み込んでいる途中で削除されたフォントは、登録しない", async () => {
    const api = fakeApi(["downloaded"]);
    let arrive!: (contents: ArrayBuffer) => void;
    api.file.mockReturnValue(new Promise((resolve) => { arrive = resolve; }));
    const { set, registered } = fakeFontSet();
    const library = createFontLibrary(api, () => set);
    const preparing = library.prepare("fira-code");
    await vi.waitFor(() => expect(api.file).toHaveBeenCalled());
    await library.remove("fira-code");
    arrive(new ArrayBuffer(8));
    await preparing;
    expect(registered.size).toBe(0);
    expect(library.snapshot().drawable.has("fira-code")).toBe(false);
  });
});
