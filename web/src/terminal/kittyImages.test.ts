import { ImageAddon } from "@xterm/addon-image";
import { Terminal } from "@xterm/xterm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { attachKittyImages } from "./kittyImages";

// 1画素の PNG。
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";
const command = (control: string, payload = "") => `\u001b_G${control};${payload}\u001b\\`;

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.unstubAllGlobals();
});

// 実物の addon を通す。addon の内部の名前（kittyAddonImages.ts）が変わると、ここが落ちる。
function kittyTerminal() {
  // jsdom は画像をデコードできないので、何度デコードしたかだけを見る。
  const decode = vi.fn(async (_source: Blob) => Object.assign(document.createElement("canvas"), { width: 1, height: 1, close: () => undefined }));
  vi.stubGlobal("createImageBitmap", decode);
  const terminal = new Terminal({ cols: 80, rows: 24, allowProposedApi: true });
  const addon = new ImageAddon();
  terminal.loadAddon(addon);
  const images = attachKittyImages(terminal, addon, {
    pixelLimit: 100, imageByteLimit: 10_000, storedOnlyByteLimit: 10_000, virtualPlacementByteLimit: 10_000,
  });
  const answers: string[] = [];
  terminal.onData((data) => answers.push(data));
  cleanups.push(() => {
    images.dispose();
    addon.dispose();
    terminal.dispose();
  });
  return {
    terminal,
    decode,
    answers,
    placements: images.virtualPlacements,
    write: (output: string) => new Promise<void>((resolve) => terminal.write(output, resolve)),
    // addon がカーソルの位置に描いた画像の画素の数。
    drawnAtCursor: () => addon.storageUsage,
  };
}

describe("kitty の仮想の配置", () => {
  it("Claude Code が分割して送る画像を、カーソルの位置に描かずに配置する", async () => {
    const { terminal, placements, write, decode, answers, drawnAtCursor } = kittyTerminal();
    await write("ab");
    await write(command("a=T,U=1,q=2,f=100,i=9920743,c=27,r=8,p=1,m=1", png.slice(0, 40)));
    await write(command("m=1,q=2", png.slice(40, 80)));
    await write(command("m=0,q=2", png.slice(80)));
    await write(command("a=p,U=1,q=2,i=9920743,c=27,r=8,p=1"));

    expect(placements.find(9920743, 0)?.placement).toEqual({ columns: 27, rows: 8 });
    expect(decode).toHaveBeenCalledTimes(1);
    expect(drawnAtCursor()).toBe(0);
    expect([terminal.buffer.active.cursorX, terminal.buffer.active.cursorY]).toEqual([2, 0]);
    expect(answers).toEqual([]);
  });

  it("データだけ先に受け取った画像も配置し、できたことを答える", async () => {
    const { placements, write, answers } = kittyTerminal();
    await write(command("a=t,f=100,i=5,q=2", png));
    expect(placements.isEmpty).toBe(true);
    await write(command("a=p,U=1,i=5,c=4,r=2,p=3"));
    expect(placements.find(5, 3)?.placement).toEqual({ columns: 4, rows: 2 });
    expect(answers).toEqual(["\u001b_Gi=5,p=3;OK\u001b\\"]);
  });

  it("仮想の配置のあとの画像は、これまでどおりカーソルの位置に描く", async () => {
    const { placements, write, drawnAtCursor } = kittyTerminal();
    await write(command("a=T,U=1,q=2,f=100,i=5,c=4,r=2,m=1", png.slice(0, 40)));
    await write(command("m=0", png.slice(40)));
    await write(command("a=T,q=2,f=100,i=6", png));
    expect(placements.images().map(({ id }) => id)).toEqual([5]);
    expect(drawnAtCursor()).toBeGreaterThan(0);
  });

  it("検査で断った画像は配置しない", async () => {
    const { placements, write, decode, answers } = kittyTerminal();
    await write(command("a=T,U=1,f=32,s=20,v=20,i=5,c=4,r=2", "AAAA"));
    expect(placements.isEmpty).toBe(true);
    expect(decode).not.toHaveBeenCalled();
    expect(answers).toEqual(["\u001b_Gi=5;EFBIG:image exceeds the terminal's limits\u001b\\"]);
  });

  it("画面の画像をすべて消す命令では消さず、送り直さずに置き直せる", async () => {
    const { placements, write, answers, drawnAtCursor } = kittyTerminal();
    await write(command("a=T,U=1,q=2,f=100,i=5,c=4,r=2", png));
    await write(command("a=T,q=2,f=100,i=6", png));
    await write(command("a=d,d=a,q=2"));
    expect(drawnAtCursor()).toBe(0);
    expect(placements.find(5, 0)?.placement).toEqual({ columns: 4, rows: 2 });
    await write(command("a=p,U=1,i=5,c=8,r=4"));
    expect(answers).toEqual(["\u001b_Gi=5;OK\u001b\\"]);
    expect(placements.find(5, 0)?.placement).toEqual({ columns: 8, rows: 4 });
  });

  it("番号を指定して消す命令は、その画像の配置を消す", async () => {
    const { placements, write } = kittyTerminal();
    await write(command("a=T,U=1,q=2,f=100,i=5,c=4,r=2,p=1", png));
    await write(command("a=p,U=1,q=2,i=5,c=8,r=4,p=2"));
    await write(command("a=T,U=1,q=2,f=100,i=6,c=4,r=2", png));
    await write(command("a=d,d=i,i=5,p=1,q=2"));
    expect(placements.find(5, 1)?.placement).toEqual({ columns: 8, rows: 4 });
    await write(command("a=d,d=I,i=5,q=2"));
    expect(placements.images().map(({ id }) => id)).toEqual([6]);
  });

  it("ターミナルをリセットすると、配置をすべて消す", async () => {
    const { placements, write } = kittyTerminal();
    for (const reset of ["\u001bc", "\u001b[!p"]) {
      await write(command("a=T,U=1,q=2,f=100,i=5,c=4,r=2", png));
      expect(placements.isEmpty).toBe(false);
      await write(reset);
      expect(placements.isEmpty).toBe(true);
    }
  });
});

describe("kitty の画像の機能の問い合わせ", () => {
  it("尋ねられたキーのうち、対応しているものだけを答える", async () => {
    const { write, answers } = kittyTerminal();
    await write(command("a=q,i=31,e=T,U=1,C=1"));
    await write(command("a=q,i=32,e=T,t=f,f=100,P=3"));
    expect(answers).toEqual(["\u001b_Gi=31,e=T,U=1,C=1;OK\u001b\\", "\u001b_Gi=32,e=T,f=100;OK\u001b\\"]);
  });

  it("対応していない動作には、e を入れずに答える", async () => {
    const { write, answers } = kittyTerminal();
    await write(command("a=q,i=31,e=f,r=1"));
    expect(answers).toEqual(["\u001b_Gi=31;OK\u001b\\"]);
  });

  it("整数でない値は、答えに写さない", async () => {
    const { write, answers } = kittyTerminal();
    await write(command("a=q,i=31,e=T,U=1,c=1 x,r=y"));
    expect(answers).toEqual(["\u001b_Gi=31,e=T,U=1;OK\u001b\\"]);
  });

  it("受け取っている途中の画像に影響しない", async () => {
    const { placements, write } = kittyTerminal();
    await write(command("a=T,U=1,q=2,f=100,i=5,c=4,r=2,m=1", png.slice(0, 40)));
    await write(command("a=q,i=31,e=T,U=1"));
    await write(command("m=0,q=2", png.slice(40)));
    expect(placements.find(5, 0)).toBeDefined();
  });
});
