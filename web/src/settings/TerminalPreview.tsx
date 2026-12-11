/* oxlint-disable sshc/no-literal-ui-text -- ターミナルの画面を真似た見本で、ターミナルの出力はどの言語でも同じに出る */
import type { CSSProperties } from "react";
import { defaultTint } from "../terminal/appearance";
import { useBackgroundImage } from "../terminal/backgroundImage";
import { useTheme } from "../theme/context";
import { chosenFont, terminalFontStack } from "../terminal/terminalFontChoice";
import { paletteForScheme } from "../terminal/themePalette";
import { paletteAttributes } from "../terminal/customPalettes";
import { useEditedPalettes } from "./customPaletteDraft";
import { defaultFontSize, fontSizeRange } from "../terminal/fontSize";
import { backgroundPlacementStyle } from "../terminal/backgroundPlacement";
import type { CursorStyle } from "../terminal/terminalLook";

// 見本の行の高さ（字の大きさの倍率）。行の高さの設定は、これに掛ける。
const previewLineHeight = 1.7;
// 既定の余白（8px）のとき、今までの見本の余白（左右 14px、上下 10px）になる幅。
const previewFrameInline = 6;
const previewFrameBlock = 2;
import type { TerminalDraft } from "./terminalSettingsDraft";

// 見本のカーソルの形。バーの幅は、設定の太さ（px）を style で当てる。
const previewCursorShapes: Record<CursorStyle, string> = {
  block: "h-[1em] w-[0.5em]",
  bar: "h-[1em]",
  underline: "h-[2px] w-[0.5em]",
};

// 選んだ配色・フォント・大きさ・太さ・カーソル・選択範囲の色・背景が、保存する前にどう見えるかを示す、動かない
// ターミナルの見本。
export function TerminalPreview({ draft }: { draft: TerminalDraft }) {
  const { background, tint, backgroundColor, fontSize } = draft;
  const { scheme } = useTheme();
  // 見本は、いまの画面のテーマで使う配色で描く。
  const palette = paletteForScheme({ palette: draft.palette, lightPalette: draft.lightPalette, scheme });
  const shownPalette = paletteAttributes(palette, useEditedPalettes());
  const fontChoice = { name: draft.font, family: draft.fontFamily };
  const backgroundURL = useBackgroundImage(background, "shownEngine");
  const chosenSize = Number(fontSize);
  const previewSize = Number.isFinite(chosenSize) && chosenSize >= fontSizeRange.min && chosenSize <= fontSizeRange.max ? chosenSize : defaultFontSize;
  const hasBackground = background !== "" && backgroundURL !== "";
  const style = {
    color: "var(--ui-term-fg)",
    fontFamily: terminalFontStack(fontChoice),
    fontSize: previewSize,
    fontWeight: draft.fontWeight,
    letterSpacing: draft.letterSpacing,
    lineHeight: previewLineHeight * draft.lineHeight,
    // 見本は窓の縁の分だけ、ターミナルの余白より広く取る。
    paddingInline: draft.padding + previewFrameInline,
    paddingBlock: draft.padding + previewFrameBlock,
    ...backgroundPlacementStyle(draft),
    ...shownPalette.style,
    ...(backgroundColor === "" ? {} : { "--ui-term-bg": backgroundColor }),
    ...(hasBackground
      ? {
          "--ui-term-image": `url("${backgroundURL}")`,
          "--ui-term-tint": String(tint ?? defaultTint),
        }
      : {}),
  } as CSSProperties;

  // One dark box as in the design: a bar with the window's three dots, then the lines. The whole box takes
  // the chosen palette and font, so the bar's faint text changes with them too.
  return (
    <div
      aria-hidden="true"
      data-terminal-preview=""
      {...(shownPalette["data-term-palette"] === undefined ? {} : { "data-term-palette": shownPalette["data-term-palette"] })}
      {...(chosenFont(fontChoice) ? { "data-term-font": fontChoice.family === "" ? fontChoice.name : "named" } : {})}
      {...(hasBackground ? { "data-term-background": background } : {})}
      style={style}
      className="overflow-hidden whitespace-nowrap rounded-inset border border-line bg-term-bg font-mono"
    >
      <div className="mb-1.5 flex items-center gap-1.5 text-2xs" style={{ color: "var(--ui-term-bright-black)" }}>
        <span className="size-2 rounded-full bg-danger" />
        <span className="size-2 rounded-full bg-notice-ink" />
        <span className="size-2 rounded-full bg-live" />
        <span>sshc · preview</span>
      </div>
      <p>
        <span style={{ color: "var(--ui-term-green)" }}>workspace</span>{" "}
        <span style={{ color: "var(--ui-term-blue)" }}>main</span>
      </p>
      <p>
        <span style={{ color: "var(--ui-term-cyan)" }}>$</span> ssh{" "}
        <span style={{ background: draft.selectionBackground === "" ? "var(--ui-term-selection)" : draft.selectionBackground, ...(draft.selectionForeground === "" ? {} : { color: draft.selectionForeground }) }}>example.com</span>
      </p>
      <p style={{ color: "var(--ui-term-bright-black)" }}>Connected to example.com</p>
      <p>
        <span style={{ color: draft.boldInBrightColors ? "var(--ui-term-bright-red)" : "var(--ui-term-red)", fontWeight: draft.fontWeightBold }}>error</span> not found
      </p>
      <p>
        <span style={{ color: "var(--ui-term-cyan)" }}>$</span>{" "}
        <span className={`inline-block translate-y-[0.12em] ${previewCursorShapes[draft.cursorStyle]}`}
          style={{ background: draft.cursorColor === "" ? "var(--ui-term-cursor)" : draft.cursorColor, ...(draft.cursorStyle === "bar" ? { width: draft.cursorWidth } : {}) }} />
      </p>
    </div>
  );
}
