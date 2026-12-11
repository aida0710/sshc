import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { usePastedImages } from "./usePastedImages";

const screenshot = () => new Blob(["png"], { type: "image/png" });

// claudeCodeStandIn は、貼り付けた場所を覚え、read を呼ぶと、その画像を読んで入力欄に印を出したことにする。
// giveUp は、印が出ないまま待つ上限が過ぎたことにする。
function claudeCodeStandIn() {
  const pasted: string[] = [];
  let shown = "❯ ";
  let settle: ((redrawn: boolean) => void) | null = null;
  let until: () => boolean = () => true;
  return {
    pasted,
    screen: {
      redrawn: (_limitMs: number, condition: () => boolean) => new Promise<boolean>((resolve) => {
        settle = resolve;
        until = condition;
      }),
      shownText: () => shown,
    },
    sendPaste: (text: string) => { pasted.push(text); },
    read: async () => {
      shown += `[Image #${pasted.length}] `;
      await act(async () => {
        if (until()) settle?.(true);
        await Promise.resolve();
      });
    },
    giveUp: async () => {
      await act(async () => {
        settle?.(false);
        await Promise.resolve();
      });
    },
  };
}

// pasting は、ターミナルの知らせを持ち、貼り付けた画像を Claude Code の代わり（claudeCode）へ渡す hook を描く。
function pasting({ attach, asking = false }: { attach: (image: Blob) => Promise<string | null>; asking?: boolean }) {
  const claudeCode = claudeCodeStandIn();
  let notice = "";
  const { result } = renderHook(() => usePastedImages({
    claudeCode: { attach, screen: claudeCode.screen, sendPaste: claudeCode.sendPaste, asking },
    notice: (next) => { notice = typeof next === "function" ? next(notice) : next; },
  }));
  return { claudeCode, paste: result.current, notice: () => notice, setNotice: (next: string) => { notice = next; } };
}

describe("usePastedImages", () => {
  it("貼り付けた画像の場所をClaude Codeに貼り付け、読まれたら送信中の知らせを消す", async () => {
    const subject = pasting({ attach: vi.fn().mockResolvedValue("/cache/screenshot.png") });

    act(() => subject.paste([screenshot()]));
    await waitFor(() => expect(subject.claudeCode.pasted).toEqual(["/cache/screenshot.png"]));
    expect(subject.notice()).toBe("Sending the image to Claude Code…");

    await subject.claudeCode.read();
    await waitFor(() => expect(subject.notice()).toBe(""));
  });

  it("読まれるのを待つあいだに出た別の知らせは消さない", async () => {
    const subject = pasting({ attach: vi.fn().mockResolvedValue("/cache/screenshot.png") });

    act(() => subject.paste([screenshot()]));
    await waitFor(() => expect(subject.claudeCode.pasted).toHaveLength(1));
    subject.setNotice("Copied");
    await subject.claudeCode.read();

    expect(subject.notice()).toBe("Copied");
  });

  it("2枚の画像は、1枚目が読まれてから2枚目を貼り付ける", async () => {
    const attach = vi.fn().mockResolvedValueOnce("/cache/first.png").mockResolvedValueOnce("/cache/second.png");
    const subject = pasting({ attach });

    act(() => subject.paste([screenshot(), screenshot()]));
    await waitFor(() => expect(subject.claudeCode.pasted).toEqual(["/cache/first.png"]));
    await subject.claudeCode.read();
    await waitFor(() => expect(subject.claudeCode.pasted).toEqual(["/cache/first.png", "/cache/second.png"]));
    await subject.claudeCode.read();
  });

  it("続けて貼り付けた画像は、前の貼り付けが読まれてから貼り付ける", async () => {
    const attach = vi.fn().mockResolvedValueOnce("/cache/first.png").mockResolvedValueOnce("/cache/second.png");
    const subject = pasting({ attach });

    act(() => subject.paste([screenshot()]));
    act(() => subject.paste([screenshot()]));
    await waitFor(() => expect(subject.claudeCode.pasted).toEqual(["/cache/first.png"]));
    expect(attach).toHaveBeenCalledOnce();
    await subject.claudeCode.read();
    await waitFor(() => expect(subject.claudeCode.pasted).toEqual(["/cache/first.png", "/cache/second.png"]));
    await subject.claudeCode.read();
  });

  it("前面にClaude Codeが見つからなければ、何も貼り付けずに知らせる", async () => {
    const subject = pasting({ attach: vi.fn().mockResolvedValue(null) });

    act(() => subject.paste([screenshot(), screenshot()]));

    await waitFor(() => expect(subject.notice()).toBe("The image cannot be pasted: Claude Code was not found in this terminal."));
    expect(subject.claudeCode.pasted).toEqual([]);
  });

  it("Claude Codeが確認の答えを待っているあいだは、画像を送らずに知らせる", async () => {
    const attach = vi.fn();
    const subject = pasting({ attach, asking: true });

    act(() => subject.paste([screenshot()]));

    await waitFor(() => expect(subject.notice()).toBe("Answer Claude Code before pasting an image."));
    expect(attach).not.toHaveBeenCalled();
  });

  it("Claude Codeに渡せない種類の画像は送らずに知らせる", async () => {
    const attach = vi.fn();
    const subject = pasting({ attach });

    act(() => subject.paste([new Blob(["BM"], { type: "image/bmp" })]));

    await waitFor(() => expect(subject.notice()).toBe("Only PNG, JPEG, GIF and WebP images can be pasted."));
    expect(attach).not.toHaveBeenCalled();
  });

  it("大きすぎる画像は送らずに知らせる", async () => {
    const attach = vi.fn();
    const subject = pasting({ attach });
    const huge = screenshot();
    Object.defineProperty(huge, "size", { value: (20 << 20) + 1 });

    act(() => subject.paste([huge]));

    await waitFor(() => expect(subject.notice()).toBe("An image over 20 MiB cannot be pasted."));
    expect(attach).not.toHaveBeenCalled();
  });

  it("Claude Codeが読まなかったときと、ファイルに書けなかったときは、渡せなかったと知らせる", async () => {
    const unread = pasting({ attach: vi.fn().mockResolvedValue("/cache/screenshot.png") });
    act(() => unread.paste([screenshot()]));
    await waitFor(() => expect(unread.claudeCode.pasted).toHaveLength(1));
    await unread.claudeCode.giveUp();
    await waitFor(() => expect(unread.notice()).toBe("The image could not be handed to Claude Code. Paste it again."));

    const unwritten = pasting({ attach: vi.fn().mockRejectedValue(new Error("request_failed")) });
    act(() => unwritten.paste([screenshot()]));
    await waitFor(() => expect(unwritten.notice()).toBe("The image could not be handed to Claude Code. Paste it again."));
    expect(unwritten.claudeCode.pasted).toEqual([]);
  });
});
