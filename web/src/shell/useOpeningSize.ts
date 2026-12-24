import { useCallback, useRef, type RefObject } from "react";
import type { TerminalAppearance, TerminalSettings } from "../api/settings";
import { splitViewGeometry } from "../splitView/geometry";
import { resolveAppearance } from "../terminal/appearance";
import { fittedTerminalSize, unfittedSize, type TerminalDrawing } from "../terminal/fittedSize";
import { measureOpeningHost } from "../terminal/openingHost";
import { resolveTerminalSettings } from "../terminal/resolvedTerminalSettings";
import { scrollbarWidth } from "../terminal/terminalDisplay";
import { terminalLookOf } from "../terminal/terminalLook";
import type { OpeningTerminal, TerminalSize } from "../terminal/terminalSize";
import { drawableFontStack, useTerminalFont } from "../terminal/useTerminalFont";
import { drawsWithWebgl } from "../terminal/webgl";
import { terminalArea } from "./terminalArea";

type OpeningSizeOptions = {
  // mainRef は、画面を出す <main> である。
  mainRef: RefObject<HTMLElement | null>;
  settings: TerminalSettings;
  hostAppearance: ReadonlyMap<string, TerminalAppearance>;
  phone: boolean;
  // detailsOpen は、ターミナルの右に、セッションの詳細の列（SessionDetailsPane.tsx）を出すか。
  detailsOpen: boolean;
};

// 1つだけで出すペインの置き場所（領域の全体）。
const onlyPane = splitViewGeometry({ sessionId: "" }, null).panes[0]!.style;

function terminalFont(settings: TerminalSettings, forConnection: TerminalAppearance | undefined) {
  const { font, fontFamily } = resolveAppearance(forConnection, settings.appearance);
  const look = terminalLookOf(forConnection, settings.appearance);
  return {
    choice: { name: font, family: fontFamily },
    face: { size: resolveTerminalSettings(settings).fontSize, weight: look.fontWeight, boldWeight: look.fontWeightBold },
  };
}

// terminalDrawing は、TerminalScreen が同じ設定で組み立てるターミナルの描き方のうち、大きさを決めるものである。
function terminalDrawing(settings: TerminalSettings, forConnection: TerminalAppearance | undefined): TerminalDrawing {
  const look = terminalLookOf(forConnection, settings.appearance);
  const { background } = resolveAppearance(forConnection, settings.appearance);
  const { choice, face } = terminalFont(settings, forConnection);
  const { webgl, display } = resolveTerminalSettings(settings);
  return {
    fontFamily: drawableFontStack(choice, face),
    fontSize: face.size,
    lineHeight: look.lineHeight,
    letterSpacing: look.letterSpacing,
    webgl: drawsWithWebgl({ enabled: webgl, backgroundImage: background !== "" }),
    padding: look.padding,
    scrollbarWidth: scrollbarWidth(display),
  };
}

// useOpeningSize は、これから開いて画面に出すセッションの、ターミナルの大きさを計算する関数を返す。シェルを、
// ターミナルを組み立てて測る前から、画面と同じ桁数で始めるために使う。計算できなければ null を返し、セッションは
// sshcエンジンの既定の大きさで始まる。計算が外れても、ターミナルは組み立てたあとに測った大きさを送る。
export function useOpeningSize(options: OpeningSizeOptions): (opening: OpeningTerminal) => TerminalSize | null {
  const latest = useRef(options);
  latest.current = options;
  // プリセットで選んだフォントは、開く前に読み込んでおく。読み込むまでは、代わりのフォントの幅しか測れない。
  const { choice, face } = terminalFont(options.settings, undefined);
  useTerminalFont(choice, face);
  return useCallback(({ alias, pane = onlyPane }: OpeningTerminal) => {
    const { mainRef, settings, hostAppearance, phone, detailsOpen } = latest.current;
    const area = mainRef.current === null ? null : terminalArea(mainRef.current, { detailsOpen });
    if (area === null) return null;
    const drawing = terminalDrawing(settings, alias === undefined ? undefined : hostAppearance.get(alias));
    const fitted = fittedTerminalSize(measureOpeningHost({ area, pane, phone }), drawing);
    // スマホのターミナルの高さは、キーバーと入力欄を出すまで分からない。行数だけがあとで変わっても、シェルは
    // プロンプトを描き直さない。
    return fitted !== null && phone ? { ...fitted, rows: unfittedSize.rows } : fitted;
  }, []);
}
