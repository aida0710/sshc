import { act, renderHook, waitFor } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultStack, fontStack } from "../ui/monospaceFonts";
import { fontLibrary } from "../fonts/fontLibrary";
import { useTerminalFont } from "./useTerminalFont";

const originalFonts = Object.getOwnPropertyDescriptor(document, "fonts");
afterEach(() => {
  if (originalFonts === undefined) Reflect.deleteProperty(document, "fonts");
  else Object.defineProperty(document, "fonts", originalFonts);
});

function deferredFont() {
  let resolve!: () => void;
  let reject!: () => void;
  const completion = new Promise<FontFace[]>((done, fail) => {
    resolve = () => done([]);
    reject = () => fail(new Error("font unavailable"));
  });
  const load = vi.fn(() => completion);
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { load, check: vi.fn(() => false) },
  });
  return { load, resolve, reject };
}

describe("useTerminalFont", () => {
  it("keeps the fallback until the selected font is available", async () => {
    const font = deferredFont();
    const { result } = renderHook(() => useTerminalFont({ name: "jetbrains-mono", family: "" }, 13));
    expect(result.current).toBe(defaultStack);
    expect(font.load).toHaveBeenCalledWith(`13px ${fontStack("jetbrains-mono")}`);
    await act(async () => { font.resolve(); });
    expect(result.current).toBe(fontStack("jetbrains-mono"));
  });

  it("uses an already loaded font on the first render", () => {
    deferredFont();
    vi.mocked(document.fonts.check).mockReturnValue(true);
    const { result } = renderHook(() => useTerminalFont({ name: "jetbrains-mono", family: "" }, 13));
    expect(result.current).toBe(fontStack("jetbrains-mono"));
  });

  // 同じ値への setState は、React が描画し直したうえで結果を捨てる。フォントは、読み込みの Promise が知らせる前から
  // check では使えると出るので、捨てられる描画がその間に入ることがある。
  it("読み込みの知らせの前に捨てられた描画があっても、フォントの変更が effect に届く", async () => {
    const font = deferredFont();
    const applied: string[] = [];
    const { result } = renderHook(() => {
      const [, setUnrelated] = useState(0);
      const stack = useTerminalFont({ name: "jetbrains-mono", family: "" }, 13);
      useEffect(() => { applied.push(stack); }, [stack]);
      return setUnrelated;
    });
    act(() => result.current(1));
    vi.mocked(document.fonts.check).mockReturnValue(true);
    act(() => result.current(1));
    await act(async () => { font.resolve(); });
    expect(applied).toEqual([defaultStack, fontStack("jetbrains-mono")]);
  });

  it("does not restore an old selection when its font finishes loading", async () => {
    const font = deferredFont();
    const { result, rerender } = renderHook(({ name }) => useTerminalFont({ name, family: "" }, 13), { initialProps: { name: "jetbrains-mono" } });
    rerender({ name: "" });
    await act(async () => { font.resolve(); });
    expect(result.current).toBe(defaultStack);
  });

  it("keeps a usable fallback when loading fails", async () => {
    const font = deferredFont();
    const { result } = renderHook(() => useTerminalFont({ name: "jetbrains-mono", family: "" }, 13));
    await act(async () => { font.reject(); });
    await waitFor(() => expect(result.current).toBe(defaultStack));
  });

  it("uses the system font without requesting a web font", () => {
    const font = deferredFont();
    const { result } = renderHook(() => useTerminalFont({ name: "", family: "" }, 13));
    expect(result.current).toBe(defaultStack);
    expect(font.load).not.toHaveBeenCalled();
  });

  it("名前で書いたフォントの並びを、読み込んでから使う", async () => {
    const font = deferredFont();
    const { result } = renderHook(() => useTerminalFont({ name: "", family: "Cascadia Code" }, 13));
    expect(result.current).toBe(defaultStack);
    expect(font.load).toHaveBeenCalledWith(`13px "Cascadia Code", ${defaultStack}`);
    await act(async () => { font.resolve(); });
    expect(result.current).toBe(`"Cascadia Code", ${defaultStack}`);
  });
});

describe("ダウンロードして使うフォント", () => {
  it("このマシンに無いあいだは、選んであってもシステムのフォントで描く", () => {
    const font = deferredFont();
    vi.spyOn(fontLibrary, "prepare").mockResolvedValue();
    const { result } = renderHook(() => useTerminalFont({ name: "fira-code", family: "" }, 13));
    expect(result.current).toBe(defaultStack);
    expect(font.load).not.toHaveBeenCalled();
  });
});
