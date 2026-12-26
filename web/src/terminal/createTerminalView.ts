import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { SerializeAddon } from "@xterm/addon-serialize";
import { Terminal, type ITheme } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { fitEmptyAlternateScreen } from "./alternateScreenLength";
import { attachEraseInPlace } from "./eraseInPlace";
import { bufferRangeText } from "./bufferLinks";
import { unfittedSize } from "./fittedSize";
import { removeDecorationsReliably } from "./decorationRemoval";
import { attachInlineImages } from "./inlineImages";
import { attachLigatures, type LigatureDrawing } from "./ligatures";
import { searchWithReadableInk } from "./searchMatchInk";
import type { displayOptions } from "./terminalDisplay";
import type { lookOptions } from "./terminalLook";
import type { operationOptions } from "./terminalOperation";
import { linkTextNamesTarget, modifierOpensLink, osc8Link } from "./links";
import type { ScreenPoint } from "./tappedLink";
import type { TerminalLinkSelection } from "./TerminalLinkPopover";
import { publishRowTextSize } from "./rowTextSize";
import { redrawOnceSymbolFontLoads } from "./terminalSymbolFont";
import { applyCurrentUnicodeWidths } from "./unicodeWidths";
import { attachWebglWhileShown } from "./webgl";

export type TerminalViewOptions = {
  // backgroundImage lets the picture behind the terminal show through its cells.
  backgroundImage: boolean;
  // look と operation は、設定が決めたカーソルと文字の描き方と、マウスとキーボードの振る舞い（terminalLook.ts、
  // terminalOperation.ts）。
  // display は、スクロールバーとなめらかなスクロール（terminalDisplay.ts）。
  look: ReturnType<typeof lookOptions>;
  operation: ReturnType<typeof operationOptions>;
  display: ReturnType<typeof displayOptions>;
  fontFamily: string;
  fontSize: number;
  theme: ITheme;
  scrollback: number;
  webgl: boolean;
  // webglSettled is called when the WebGL renderer has loaded, or could not be.
  webglSettled: () => void;
  ligatures: boolean;
  // selectLink opens what an OSC 8 link offers, for a click without the modifier that opens it at once.
  selectLink: (link: TerminalLinkSelection["link"], point: ScreenPoint) => void;
  // openLink は、修飾キーを押したままのクリックで OSC 8 のリンクをすぐ開く。
  openLink: (link: TerminalLinkSelection["link"], point: ScreenPoint) => void;
};

// TerminalViewParts is a terminal opened in its container, with the addons the view still reaches for.
export type TerminalViewParts = {
  view: Terminal;
  fit: FitAddon;
  searchAddon: SearchAddon;
  serializeAddon: SerializeAddon;
  ligatureDrawing: LigatureDrawing;
  renderer: ReturnType<typeof attachWebglWhileShown>;
  dispose: () => void;
};

// createTerminalView は、1つのセッションの xterm のターミナルを組み立てて container に開く。設定、大きさ合わせ・検索・
// 書き出しのアドオン、画像、合字、WebGL の描画と、xterm.js の不具合の直し（大きさを変えたあとの代替画面、消した装飾の色）
// を持つ。
export function createTerminalView(container: HTMLElement, options: TerminalViewOptions): TerminalViewParts {
  const view: Terminal = new Terminal({
    allowProposedApi: true,
    allowTransparency: options.backgroundImage,
    ...unfittedSize,
    convertEol: false,
    ...options.look,
    ...options.operation,
    ...options.display,
    fontFamily: options.fontFamily,
    fontSize: options.fontSize,
    theme: options.theme,
    scrollback: options.scrollback,
    // Clearing the screen at a prompt (Ctrl+L in bash and zsh) moves what
    // was on it into the scrollback instead of erasing it, as VTE, Windows
    // Terminal and Ghostty do. `clear` still empties the scrollback (CSI 3 J).
    scrollOnEraseInDisplay: true,
    // A drag goes to a program that reads the mouse (Claude Code, vim, tmux).
    // xterm.js lets Shift take the drag back for selecting, except on macOS,
    // where only Option does and only with this on.
    macOptionClickForcesSelection: true,
    // Programs ask whether the kitty keyboard protocol is there (CSI ? u)
    // before they turn it on; xterm.js answers and encodes the keys itself.
    vtExtensions: { kittyKeyboard: true },
    linkHandler: {
      activate: (event, target, range) => {
        const link = osc8Link({ target, visibleText: bufferRangeText(view.buffer.active, range), start: range.start.x - 1, end: range.end.x });
        if (link === null) return;
        if (modifierOpensLink(event) && linkTextNamesTarget(link)) {
          options.openLink(link, event);
          return;
        }
        options.selectLink(link, event);
      },
    },
  });
  applyCurrentUnicodeWidths(view);
  const alternateScreen = fitEmptyAlternateScreen(view);
  const eraseInPlace = attachEraseInPlace(view);
  removeDecorationsReliably(view);
  const fit = new FitAddon();
  const searchAddon = new SearchAddon({ highlightLimit: 1000 });
  view.loadAddon(fit);
  view.loadAddon(searchWithReadableInk(searchAddon));
  const serializeAddon = new SerializeAddon();
  view.loadAddon(serializeAddon);
  view.open(container);
  const inlineImages = attachInlineImages(view);
  const ligatureDrawing = attachLigatures(view, options.ligatures);
  const rowTextSize = publishRowTextSize(view);
  const renderer = attachWebglWhileShown(view, {
    enabled: options.webgl,
    backgroundImage: options.backgroundImage,
    webglSettled: options.webglSettled,
  });
  const stopWaitingForSymbolFont = redrawOnceSymbolFontLoads(view);
  return {
    view,
    fit,
    searchAddon,
    serializeAddon,
    ligatureDrawing,
    renderer,
    dispose: () => {
      stopWaitingForSymbolFont();
      alternateScreen.dispose();
      eraseInPlace.dispose();
      inlineImages.dispose();
      ligatureDrawing.dispose();
      rowTextSize.dispose();
      renderer.dispose();
      view.dispose();
    },
  };
}
