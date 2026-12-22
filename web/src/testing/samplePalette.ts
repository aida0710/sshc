import type { TerminalPalette } from "../terminal/paletteColors";

// samplePalette は、テストで使う、ユーザーが作った配色。
export function samplePalette(id: string, name: string): TerminalPalette {
  return {
    id,
    name,
    colors: {
      background: "#101418", foreground: "#d8dee9", cursor: "#ffcc00", selection: "#2e3440", // palette-exempt: ユーザーが選んだ色の例
      black: "#3b4252", red: "#bf616a", green: "#a3be8c", yellow: "#ebcb8b", blue: "#81a1c1", magenta: "#b48ead", cyan: "#88c0d0", white: "#e5e9f0", // palette-exempt: ユーザーが選んだ色の例
      brightBlack: "#4c566a", brightRed: "#d08770", brightGreen: "#b5d19c", brightYellow: "#f0d399", brightBlue: "#8fbcbb", brightMagenta: "#c895bf", brightCyan: "#93ccdc", brightWhite: "#eceff4", // palette-exempt: ユーザーが選んだ色の例
    },
  };
}
