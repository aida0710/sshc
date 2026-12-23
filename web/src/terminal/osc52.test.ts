import { describe, expect, it, vi } from "vitest";
import { attachOsc52Clipboard, decodeOsc52 } from "./osc52";

describe("OSC 52 clipboard writes", () => {
  it("decodes bounded UTF-8 clipboard payloads", () => {
    expect(decodeOsc52(`c;${btoa("hello")}`)).toBe("hello");
    expect(decodeOsc52("c;?")) .toBeNull();
    expect(decodeOsc52("p;aGVsbG8=")) .toBeNull();
    expect(decodeOsc52(`c;${btoa("too long")}`, 3)).toBeNull();
  });

  it("swallows requests but writes only after explicit enablement", async () => {
    let handler: ((data: string) => boolean) | undefined;
    let allowed = false;
    const writeText = vi.fn(async () => undefined);
    const dispose = vi.fn();
    const detach = attachOsc52Clipboard({
      parser: { registerOscHandler: vi.fn((_identifier, next) => { handler = next; return { dispose }; }) },
      writesAllowed: () => allowed,
      replaying: () => false,
      writeText,
    });

    expect(handler?.(`c;${btoa("blocked")}`)).toBe(true);
    expect(writeText).not.toHaveBeenCalled();
    allowed = true;
    expect(handler?.(`c;${btoa("copied")}`)).toBe(true);
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith("copied"));
    detach();
    expect(dispose).toHaveBeenCalledOnce();
  });

  function blockedBy(data: string, replaying = false): boolean {
    let handler: ((data: string) => boolean) | undefined;
    const blocked = vi.fn();
    attachOsc52Clipboard({
      parser: { registerOscHandler: vi.fn((_identifier, next) => { handler = next; return { dispose: vi.fn() }; }) },
      writesAllowed: () => false,
      replaying: () => replaying,
      writeText: async () => undefined,
      blocked,
    });
    expect(handler?.(data)).toBe(true);
    return blocked.mock.calls.length > 0;
  }

  it("許可していないあいだにプログラムがコピーすると、断ったことを伝える", () => {
    expect(blockedBy(`c;${btoa("hello")}`)).toBe(true);
  });

  it.each([["クリップボードの読み取り", "c;?"], ["読めない中身", "c;*"], ["クリップボードではない選択", `p;${btoa("hello")}`]])("%sの要求は、断ったコピーとして伝えない", (_name, data) => {
    expect(blockedBy(data)).toBe(false);
  });

  it("過去の出力を描き直しているあいだのコピーは、断ったこととして伝えない", () => {
    expect(blockedBy(`c;${btoa("hello")}`, true)).toBe(false);
  });
});
