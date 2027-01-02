import { describe, expect, it } from "vitest";
import { importPalette } from "./paletteImport";

const ansi = ["#000000", "#cc0000", "#4e9a06", "#c4a000", "#3465a4", "#75507b", "#06989a", "#d3d7cf",
  "#555753", "#ef2929", "#8ae234", "#fce94f", "#729fcf", "#ad7fa8", "#34e2e2", "#eeeeec"];

describe("配色のファイルの取り込み", () => {
  it("Windows Terminal の配色を読み、purple を紫として読む", () => {
    const text = JSON.stringify({
      name: "Tango Night", background: "#101010", foreground: "#EEEEEE", cursorColor: "#FFCC00", selectionBackground: "#333333",
      black: ansi[0], red: ansi[1], green: ansi[2], yellow: ansi[3], blue: ansi[4], purple: ansi[5], cyan: ansi[6], white: ansi[7],
      brightBlack: ansi[8], brightRed: ansi[9], brightGreen: ansi[10], brightYellow: ansi[11], brightBlue: ansi[12], brightPurple: ansi[13], brightCyan: ansi[14], brightWhite: ansi[15],
    });
    const imported = importPalette({ fileName: "scheme.json", text });
    expect(imported?.name).toBe("Tango Night");
    expect(imported?.colors).toMatchObject({ background: "#101010", foreground: "#eeeeee", cursor: "#ffcc00", magenta: ansi[5], brightMagenta: ansi[13] });
  });

  it("Windows Terminal の settings.json なら、最初の配色を読む", () => {
    const scheme = Object.fromEntries([["name", "First"], ["background", "#101010"], ["foreground", "#eeeeee"],
      ...["black", "red", "green", "yellow", "blue", "purple", "cyan", "white"].map((name, index) => [name, ansi[index]]),
      ...["brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightPurple", "brightCyan", "brightWhite"].map((name, index) => [name, ansi[index + 8]])]);
    expect(importPalette({ fileName: "settings.json", text: JSON.stringify({ schemes: [scheme, { ...scheme, name: "Second" }] }) })?.name).toBe("First");
  });

  it("iTerm2 の .itermcolors を読み、名前はファイルの名前から取る", () => {
    const color = (hex: string) => {
      const [red, green, blue] = [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255);
      return `<dict><key>Blue Component</key><real>${blue}</real><key>Green Component</key><real>${green}</real><key>Red Component</key><real>${red}</real></dict>`;
    };
    const entries = [["Background Color", "#101010"], ["Foreground Color", "#eeeeee"], ...ansi.map((hex, index) => [`Ansi ${index} Color`, hex])];
    const text = `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>${entries.map(([key, hex]) => `<key>${key}</key>${color(hex!)}`).join("")}</dict></plist>`;
    const imported = importPalette({ fileName: "Harbor.itermcolors", text });
    expect(imported?.name).toBe("Harbor");
    expect(imported?.colors).toMatchObject({ background: "#101010", red: ansi[1], brightWhite: ansi[15] });
  });

  // 取り込みは断らず、取り込んだ人が名前の欄で直せるようにする。
  it.each([
    { named: "ファイルに書いてある名前", name: "ops\u202edunlin", fileName: "scheme.json", imported: "opsdunlin" },
    { named: "ファイルの名前", name: undefined, fileName: "\u2066mirage\u2069.json", imported: "mirage" },
    { named: "双方向制御文字しかない名前（ファイルの名前を使う）", name: "\u202e \u202c", fileName: "pelican.json", imported: "pelican" },
    { named: "双方向制御文字しかない、ファイルに書いてある名前とファイルの名前", name: "\u202e", fileName: "\u202e.json", imported: "" },
  ])("$namedから、双方向制御文字を取り除く", ({ name, fileName, imported }) => {
    const names = ["black", "red", "green", "yellow", "blue", "purple", "cyan", "white",
      "brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightPurple", "brightCyan", "brightWhite"];
    const text = JSON.stringify({ name, background: "#101010", foreground: "#eeeeee", ...Object.fromEntries(names.map((field, index) => [field, ansi[index]])) });
    expect(importPalette({ fileName, text })?.name).toBe(imported);
  });

  it("Ghostty の配色を読み、# の無い色も読む", () => {
    const text = ["# Harbor", "background = 101010", "foreground = #eeeeee", "cursor-color = #ffcc00", ...ansi.map((hex, index) => `palette = ${index}=${hex}`)].join("\n");
    expect(importPalette({ fileName: "harbor", text })?.colors).toMatchObject({ background: "#101010", cursor: "#ffcc00", blue: ansi[4] });
  });

  it("kitty の配色を読み、カーソルと選択範囲が無ければ字の色と明るい黒にする", () => {
    const text = ["background #101010", "foreground #eeeeee", ...ansi.map((hex, index) => `color${index} ${hex}`)].join("\n");
    expect(importPalette({ fileName: "harbor.conf", text })?.colors).toMatchObject({ cursor: "#eeeeee", selection: ansi[8] });
  });

  it("16 色のどれかが無ければ、配色として読まない", () => {
    const text = ["background #101010", "foreground #eeeeee", ...ansi.slice(0, 15).map((hex, index) => `color${index} ${hex}`)].join("\n");
    expect(importPalette({ fileName: "short.conf", text })).toBeNull();
    expect(importPalette({ fileName: "broken.json", text: "{ not json" })).toBeNull();
  });
});
