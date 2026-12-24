import type { Dispatch, SetStateAction } from "react";
import type { SearchAddon } from "@xterm/addon-search";
import type { Terminal } from "@xterm/xterm";
import type { TerminalSession, TerminalSessionsApi } from "../api/terminalSessions";
import type { Translate } from "../i18n/context";
import { keyBarInput, withModifiers, type KeyBarKey, type KeyModifiers } from "../keybar/keySequences";
import { clipboard } from "../ui/clipboard";
import { hasOnScreenKeyboard } from "../ui/softKeyboard";
import { cursorAnimationEnabled } from "../ui/reducedMotion";
import { attachFontZoom } from "./attachFontZoom";
import { attachTerminalSequences } from "./attachTerminalSequences";
import { attachShortcuts } from "../keyconfig/attachShortcuts";
import { attachTerminalClipboard, prepareTerminalPaste, type TerminalClipboardSettings } from "./clipboard";
import type { CommandBlock } from "./commandBlocks";
import { attachCommandDisplay, type CommandDisplay } from "./commandDisplay";
import type { ConversationWatch } from "./conversationWatch";
import { createTerminalView } from "./createTerminalView";
import { resizeRewritingCursorLine } from "./cursorLineRewrite";
import { textBeforeCursor } from "./cursorLineText";
import { steppedFontSize } from "./fontSize";
import { forwardTerminalData } from "./forwardTerminalData";
import { attachHeldButtonMouseModes } from "./heldButtonMouseModes";
import { encodeIntlYen } from "./intlYenKey";
import { attachKeyboardSlide } from "./keyboardSlide";
import type { LigatureDrawing } from "./ligatures";
import { attachLinkProvider } from "./linkProvider";
import { attachLinkUnderlines, type LinkUnderlines } from "./linkUnderlines";
import { cellHeight, observeTerminalSize, syncTerminalInputPosition } from "./metrics";
import type { TerminalProgress } from "./osc9Progress";
import { createTerminalOutput } from "./output";
import { inspectTerminalPaste } from "./pasteGuard";
import { attachPromptCursorClicks } from "./promptCursor";
import { attachPromptJumpKeys, type PromptJump } from "./promptJump";
import { watchRowsMotion } from "./rowsMotion";
import { createScrollbackOffset } from "./scrollbackOffset";
import { asksForSecret, secretPromptRowsRead } from "./secretPrompt";
import { attachSelectionFitHold } from "./selectionFitHold";
import { selectionHeldIn } from "./selectionOverlay";
import { createStatusLineRouter } from "./statusLine";
import { createStatusLineTerminal, type StatusLineTerminal } from "./statusLineTerminal";
import type { ExitReport } from "./stream";
import { createStreamLink, type StreamLink, type StreamLinkController } from "./streamLink";
import { cellAtPoint, type BufferCell, type ScreenPoint } from "./tappedLink";
import { registerTerminalActions } from "./terminalActions";
import { terminalCopyActions, type TerminalCopyActions } from "./terminalCopyActions";
import { isInNoticeCard } from "./terminalFocus";
import type { TerminalLinkSelection } from "./TerminalLinkPopover";
import { terminalDisplayTitle } from "./terminalPresentation";
import { displayOptions, type TerminalDisplay } from "./terminalDisplay";
import { lookOptions, themeWithLook, type TerminalLook } from "./terminalLook";
import { operationOptions, type TerminalOperation } from "./terminalOperation";
import { terminalTheme } from "./theme";
import type { ProgramBackgroundFill } from "./programBackground";
import type { TerminalIdentity } from "./terminalIdentity";
import { watchProgramBackground, type ProgramBackgroundWatch } from "./programBackgroundWatch";
import { attachTouchScroll } from "./touchScroll";
import { terminalTouchScrollTarget } from "./touchScrollTarget";
import { isTerminalShown, watchTerminalShown } from "./terminalVisibility";

// TerminalLiveValues は、組み立てたターミナルが、呼ばれた時点で読む値である。ターミナルはセッションごとに
// 1度しか組み立てないので、あとから変わる値はすべてここを通して読む。画面は、描くたびに最新の値を入れる。
export type TerminalLiveValues = {
  session: TerminalSession;
  t: Translate;
  // active は、ユーザーが今このターミナルで作業しているかである。
  active: boolean;
  // inPane は、Terminal の画面に並ぶペインの1つかである（TerminalView の inPane）。
  inPane: boolean;
  // touch は、指で操作するターミナルかである。
  touch: boolean;
  everyLinkUnderlined: boolean;
  allowWindowsPaths: boolean;
  // shownFontSize は今のフォントサイズ、settingsFontSize は設定が決めた大きさである。
  shownFontSize: number;
  settingsFontSize: number;
  reducedMotion: boolean;
  // look は、カーソルと文字の描き方、operation は、マウスとキーボードの振る舞いの設定である。
  look: TerminalLook;
  operation: TerminalOperation;
  // display は、スクロールバー・なめらかなスクロール・フォーカスの無いペインの薄さの設定である。
  display: TerminalDisplay;
  clipboardSettings: TerminalClipboardSettings;
  osc52Enabled: boolean;
  jisYenBackslash: boolean;
  commandMarks: boolean;
  commandScrollbarMarks: boolean;
  // programBackgroundFill は、プログラムの背景色を余白に使うかの設定である。
  programBackgroundFill: ProgramBackgroundFill;
  // terminalIdentity は、中のプログラムに伝えるターミナルの名前である。
  terminalIdentity: TerminalIdentity;
  // reconnectByEnter は、エンジンの行が Enter でつなぎ直すと言っているあいだの、つなぎ直す操作である。
  // キーがセッションへ届くあいだは null。
  reconnectByEnter: (() => void) | null;
  onExit: ((exit: ExitReport) => void) | undefined;
  // onProgramStateChanged は、プログラムが何をしているかを知らせた（OSC 7501）ときに呼ぶ。
  onProgramStateChanged: (() => void) | undefined;
};

// TerminalStartOptions は、組み立てるときに1度だけ読む値である。変わったら組み立て直すか、画面が
// 組み立てたあとのターミナルへ当て直す。
export type TerminalStartOptions = {
  api: Pick<TerminalSessionsApi, "terminalStreamTicket" | "streamPath">;
  // backgroundImage は背景の画像が設定されているか、backgroundLoaded はその画像を読めたかである。
  backgroundImage: boolean;
  backgroundLoaded: boolean;
  fontFamily: string;
  scrollback: number;
  webgl: boolean;
  ligatures: boolean;
};

// TerminalWiring は、ターミナルで起きたことを画面へ伝える先と、画面の持ち物でターミナルが使うものである。
// どれも画面が生きているあいだ同じ関数なので、組み立てるときに1度受け取る。
export type TerminalWiring = {
  link: (link: StreamLink) => void;
  // notice は少しのあいだ出す知らせ、problem は断られた理由を伝える。
  notice: (message: string) => void;
  problem: (message: string) => void;
  directory: (directory: string) => void;
  progress: Dispatch<SetStateAction<TerminalProgress>>;
  // statusLineHeight は、プログラムが出すステータス行の高さを伝える。出ていなければ null。
  statusLineHeight: (height: number | null) => void;
  topCommand: (block: CommandBlock | null) => void;
  pointCommand: (block: CommandBlock, mark: DOMRect) => void;
  leaveCommand: () => void;
  closeCommandCard: () => void;
  cursorAtSecretPrompt: (asking: boolean) => void;
  // programBackground は、余白に使うプログラムの背景色（#rrggbb）を伝える。使わないなら null。
  programBackground: (colour: string | null) => void;
  // reviewPaste は、確かめてから送る貼り付けを画面に渡す。dropPasteReview は、確かめている貼り付けを取り下げる。
  reviewPaste: (text: string) => void;
  dropPasteReview: () => void;
  // pasteImages は、文字の無い貼り付けに入っていた画像を画面に渡す。
  pasteImages: (images: readonly Blob[]) => void;
  // zoom は、このターミナルだけのフォントサイズ（size）と、そのときの設定の大きさ（base）を伝える。null は
  // 設定の大きさに戻す。
  zoom: (zoomed: { base: number; size: number } | null) => void;
  selectLink: (link: TerminalLinkSelection["link"], point: ScreenPoint) => void;
  // openLink は、修飾キーを押したままのクリックで URL をすぐ開く。localhost のリンクを転送してから開くかは、画面が決める。
  openLink: (link: TerminalLinkSelection["link"], point: ScreenPoint) => void;
  openQuickCommands: () => void;
  openSnippetInQuickCommands: (snippetId: string) => void;
  takeModifiers: () => KeyModifiers;
  search: {
    bind: (view: Terminal, search: SearchAddon, container: HTMLElement) => () => void;
    // resizeAround は、検索の今の一致を見せたまま、画面の大きさを変える resize を行う。
    resizeAround: (resize: () => void) => void;
    hasFocus: () => boolean;
    isSelectingMatch: () => boolean;
    show: () => void;
  };
  // typingElsewhere は、ユーザーがこのターミナルの画面のほかの欄に打っているかを返す。
  typingElsewhere: () => boolean;
  // takeFocus は、見えている打つ場所（チャットに覆われていなければ、このターミナル）にフォーカスする。
  takeFocus: () => void;
  // linkDrawnLive は、リンクがつながっているときの形で画面が描かれているか（上に「接続中」の帯が無いか）を返す。
  linkDrawnLive: () => boolean;
  // conversation は、会話が変わったことの知らせを受け取る口である。ストリームを付け直すたびに頼み直させる。
  // 組み立て直しても知らせの受け手が替わらないよう、組み立てる側が持つ。
  conversation: ConversationWatch;
};

// AssembledTerminal は、組み立てた1つのセッションのターミナルである。
export type AssembledTerminal = {
  view: Terminal;
  // fit は、ターミナルを入れ物の大きさに合わせ直し、その大きさをエンジンへ伝える。
  fit: () => void;
  // send は、打ったものとして送る。sendKey は、キーバーのキーを送る。paste は、貼り付けとして送る。どれもユーザーの
  // 入力なので、上へスクロールしていれば、一番下へ戻してから送る。
  send: (text: string) => void;
  sendKey: (key: KeyBarKey) => void;
  paste: (text: string) => void;
  // moveCursorTo は、打っている行の cell へ、シェルのカーソルを矢印のキーで動かす。押した行は見えているので、
  // 画面は動かさない。
  moveCursorTo: (cell: BufferCell) => void;
  // touchStoppedScrolling は、今の指（離したあとは最後の指）が、払ったあとの惰性で動いていた行に触れて止めたかである。
  touchStoppedScrolling: () => boolean;
  copy: TerminalCopyActions;
  prompts: PromptJump;
  commandDisplay: CommandDisplay;
  linkUnderlines: LinkUnderlines;
  ligatureDrawing: LigatureDrawing | null;
  statusLine: StatusLineTerminal;
  programBackground: ProgramBackgroundWatch;
  link: StreamLinkController;
  dispose: () => void;
};

// assembleTerminal は、container の中に1つのセッションのターミナルを組み立てる。xterm.js とそのアドオン、
// エンジンとのストリーム、入力、コピーと貼り付け、リンク、コマンドのマーカーをつなぎ、ストリームをつなぎ始める。
export function assembleTerminal({ container, live, start, wiring }: {
  container: HTMLElement;
  live: () => TerminalLiveValues;
  start: TerminalStartOptions;
  wiring: TerminalWiring;
}): AssembledTerminal {
  const sessionId = live().session.id;
  const translate: Translate = (key, values) => live().t(key, values);
  // fitLater は、あとで作る合わせ直し（fitAndSync を、文字を選んでいるあいだ待たせる形で包んだもの）を、先に作る
  // 部品から呼ぶための入口である。
  let fitLater: () => void = () => {};

  const parts = createTerminalView(container, {
    backgroundImage: start.backgroundImage,
    look: lookOptions(live().look, live().session.state !== "exited" && cursorAnimationEnabled(live().reducedMotion)),
    operation: operationOptions(live().operation),
    display: displayOptions(live().display, live().reducedMotion),
    fontFamily: start.fontFamily,
    fontSize: live().shownFontSize,
    theme: themeWithLook(terminalTheme(container, start.backgroundLoaded), live().look),
    scrollback: start.scrollback,
    webgl: start.webgl,
    webglSettled: () => fitLater(),
    ligatures: start.ligatures,
    selectLink: wiring.selectLink,
    openLink: wiring.openLink,
  });
  const { view, fit, searchAddon, serializeAddon, renderer } = parts;
  const measured = () => container.clientWidth !== 0 && container.clientHeight !== 0;
  // ペインは、ほかの画面に隠れているあいだも WebGL のレンダラーを持ち続ける（TerminalView の inPane）。
  const wantsRenderer = () => measured() || live().inPane;
  renderer.shown(wantsRenderer());

  const unbindSearch = wiring.search.bind(view, searchAddon, container);
  const copy = terminalCopyActions({
    view,
    serializeAddon,
    title: () => terminalDisplayTitle(live().session),
    t: translate,
    notice: wiring.notice,
    problem: wiring.problem,
  });

  const statusLine = createStatusLineTerminal(view);
  // replaySizeHeld は、履歴を、書かれたときの大きさで流し直しているあいだ真である（output.ts）。そのあいだ
  // ターミナルは入れ物に合わせず、その大きさをエンジンへも伝えない。
  let replaySizeHeld = false;
  const output = createTerminalOutput(createStatusLineRouter({
    screen: view,
    statusLine: () => statusLine,
    shownChanged: (shown) => {
      if (shown) statusLine.clear();
      wiring.statusLineHeight(shown ? cellHeight(view, container) : null);
    },
  }), {
    replayAt: (size) => {
      replaySizeHeld = true;
      if (view.cols !== size.cols || view.rows !== size.rows) view.resize(size.cols, size.rows);
    },
    replayed: () => {
      replaySizeHeld = false;
      fitAndSync();
    },
  });
  const sequences = attachTerminalSequences({
    view,
    t: translate,
    replaying: () => output.isReplaying(),
    clipboardWritesAllowed: () => live().osc52Enabled,
    identity: () => live().terminalIdentity,
    reply: (sequence) => reportToProgram(sequence),
    notice: wiring.notice,
    problem: wiring.problem,
    setDirectory: wiring.directory,
    setProgress: wiring.progress,
    programStatusReported: () => live().onProgramStateChanged?.(),
  });
  const { kittyClipboard, prompt: promptCursor, prompts } = sequences;
  const commandDisplay = attachCommandDisplay(view, sequences.commandBlocks, {
    container,
    marks: () => live().commandMarks,
    scrollbarMarks: () => live().commandScrollbarMarks,
    point: wiring.pointCommand,
    leave: wiring.leaveCommand,
    topChanged: wiring.topCommand,
  });
  const programBackground = watchProgramBackground(view, {
    fill: () => live().programBackgroundFill,
    changed: wiring.programBackground,
  });
  const detachPromptJumpKeys = attachPromptJumpKeys(container, prompts);
  const detachPromptClicks = attachPromptCursorClicks({
    container,
    prompt: promptCursor,
    cellAt: (point) => cellAtPoint(view, point),
    hasSelection: () => view.hasSelection(),
    enabled: () => !live().touch,
    send: (keys) => send(keys),
  });
  const linkUnderlines = attachLinkUnderlines(view, {
    everyLink: () => live().everyLinkUnderlined,
    allowWindowsPaths: () => live().allowWindowsPaths,
  });
  const terminalLinks = attachLinkProvider(view, {
    open: wiring.openLink,
    select: wiring.selectLink,
    point: linkUnderlines.point,
    allowWindowsPaths: () => live().allowWindowsPaths,
  });

  // sentSize は、今のストリームへ最後に伝えた大きさである。
  let sentSize = "";
  const syncSize = () => {
    // 隠れているセッションを出し直すときは、入れ物を測れるまで PTY の大きさを保つ。xterm の最初の 80x24 を
    // 送らない。
    if (!measured()) return;
    if (!wiring.linkDrawnLive()) return;
    const stream = link.currentStream();
    const size = `${view.cols}x${view.rows}`;
    if (stream === null || view.cols === 0 || view.rows === 0 || size === sentSize) return;
    sentSize = size;
    stream.resize(view.cols, view.rows);
  };

  const link = createStreamLink({
    sessionId,
    api: start.api,
    onLink: wiring.link,
    onAttached: () => {
      sentSize = "";
      output.abandonReplay();
      // 新しいストリームは、エンジンから見ると「見えている」で始まる。本当のところをすぐ伝える。
      link.currentStream()?.reportShown(isTerminalShown(container));
      wiring.conversation.attached();
      const current = live();
      if (current.active && !current.touch && current.session.state !== "exited" && !wiring.search.hasFocus() && !wiring.typingElsewhere() && !isInNoticeCard()) {
        wiring.takeFocus();
      }
      fitAndSync();
    },
    onReplay: (replay, resumed) => {
      output.beginReplay(replay, { sized: !resumed });
      if (!replay.truncated) return;
      // 出力を失ったのは、切れていたリンクだけである。出し直した画面に無いのは、セッションのいちばん古い
      // 出力だけである。
      wiring.notice(translate(resumed ? "terminal.replayTruncated" : "terminal.replayTruncatedOldest"));
    },
    onSkipped: (screen) => {
      output.skip(screen);
      wiring.notice(translate("terminal.outputSkipped"));
    },
    // 出力だけでは、確かめている貼り付けを取り下げない。全画面のプログラムはいつも描き直すし、確認を
    // 開いたときのフォーカスの変化でも描き直す。
    onOutput: output.write,
    // 貼り付けは、もう無いシェルに向けて確かめたものである。
    onShellReplaced: wiring.dropPasteReview,
    onConversation: wiring.conversation.received,
    onExit: (exit) => {
      view.options.cursorBlink = false;
      wiring.dropPasteReview();
      live().onExit?.(exit);
    },
    onClose: () => {
      output.abandonReplay();
      wiring.dropPasteReview();
      wiring.conversation.closed();
    },
  });

  // fitWaiting は、出力を読み終えるのを待っている合わせ直しがあるあいだ真である。待つのは1つでよい。大きさは、合わせる
  // ときに測る。
  let fitWaiting = false;
  const fitAndSync = () => {
    renderer.shown(wantsRenderer());
    if (fitWaiting) return;
    fitWaiting = true;
    output.whenParsed(() => {
      fitWaiting = false;
      fitNow();
    });
  };
  const fitNow = () => {
    if (!measured() || replaySizeHeld) return;
    // WebGL のレンダラーを読み込んでいるあいだのマスは DOM のレンダラーのもので、WebGL が描く整数の
    // ピクセルより広い。このマスで合わせると、桁が1つ減ってから戻る。xterm.js はカーソルのある行を折り返し
    // 直さないので、プロンプトの右の端の字が消え、プログラムも少ない桁数を受け取る。レンダラーが落ち着いたら
    // 合わせる（webglSettled）。
    if (renderer.attaching()) return;
    try {
      // エンジンがまだつないでいるあいだ、カーソルのある行はエンジン自身の問い（ホスト鍵、パスワード）で、
      // 新しい幅で描き直すものがいない（resizeRewritingCursorLine）。
      const asking = live().session.state === "connecting" || live().session.state === "reconnecting";
      if (asking) resizeRewritingCursorLine(view, () => fit.fit());
      else wiring.search.resizeAround(() => fit.fit());
      if (live().touch) syncTerminalInputPosition(view);
    } catch {
      return;
    }
    syncSize();
    view.refresh(0, Math.max(0, view.rows - 1));
  };
  // キーボードや向きが変わったら、PTY の大きさを変える。文字を選んでいるあいだに画面が伸びただけなら、選び
  // 終わるまで待つ（selectionFitHold.ts）。最初の合わせは、残りをつないだあとで observeTerminalSize が行う。
  const selectionFitHold = attachSelectionFitHold(container, {
    fit: fitAndSync,
    current: () => ({ cols: view.cols, rows: view.rows }),
    proposed: () => fit.proposeDimensions(),
  });
  fitLater = selectionFitHold.fit;

  // 指はスクロールバックを、ブラウザのページのようにピクセル単位で動かす。xterm.js だけでは1行ずつ動く。
  const scrollbackOffset = createScrollbackOffset(container, view);
  // 行が動いて描かれているかは、払ったあとに触れた指が、動く行を止めたのか、止まった行を押したのかを分ける。
  // 1行の途中までずらすのは xterm.js の描き直しではないので、ここで伝える。
  const rowsMotion = watchRowsMotion(view);
  const smoothScrollback = {
    room: () => scrollbackOffset.room(),
    show: (fraction: number) => {
      rowsMotion.moved();
      scrollbackOffset.show(fraction);
    },
  };
  const touchScroll = attachTouchScroll(container, terminalTouchScrollTarget(view, smoothScrollback), {
    cellHeight: () => cellHeight(view, container),
    selectionHeld: () => selectionHeldIn(container),
    reducedMotion: () => live().reducedMotion,
    rowsMoving: rowsMotion.moving,
  });
  const detachHeldButtonMouseModes = attachHeldButtonMouseModes(view, container);
  const zoomTo = (size: number) => wiring.zoom({ base: live().settingsFontSize, size });
  const detachFontZoom = attachFontZoom(container, {
    fontSize: () => live().shownFontSize,
    setFontSize: zoomTo,
  });
  // つまむ操作と同じく、フォントサイズのキーはこのターミナルだけを変え、保存しない。
  const shortcutHandlers = {
    increaseFontSize: () => zoomTo(steppedFontSize(live().shownFontSize, 1)),
    decreaseFontSize: () => zoomTo(steppedFontSize(live().shownFontSize, -1)),
    resetFontSize: () => wiring.zoom(null),
    quickCommands: wiring.openQuickCommands,
  };
  const detachShortcuts = attachShortcuts(container, shortcutHandlers);

  // disposed は、片付けたあと真である。片付けたターミナルへは何も送らない。
  let disposed = false;
  // showNewestRows は、上へスクロールしていれば、指を離したあとの惰性を止めて一番下へ戻す。xterm.js が戻すのは、
  // 自分が受け取った打鍵と貼り付けのときだけである（scrollOnUserInput）。入力欄・キーバーと、sshc が先に受け取る
  // 貼り付けとキーは、送る前にここで戻す。戻さないと、返事が見えている行の外に描かれる。惰性を止めないと、次の
  // フレームでまた古い行へ動く。全画面のプログラムの画面にはスクロールバックが無いので、何もしない。入力で一番下へ
  // 戻さない設定のときも、何もしない。
  const showNewestRows = () => {
    const buffer = view.buffer.active;
    if (disposed || !live().operation.scrollOnInput || buffer.viewportY === buffer.baseY) return;
    touchScroll.cancel();
    view.scrollToBottom();
  };
  // send は、画面を動かさずに送る。プロンプトのカーソルを動かす矢印も送る。xterm.js が受け取った打鍵は、xterm.js が
  // 一番下へ戻してからここへ来る。
  const send = (text: string) => {
    if (disposed) return;
    // Enter でつなぎ直すあいだ、ほかのキーはどこへも行かない。つなぎ直したシェルに打たれると、コマンドとして
    // 走ってしまう。
    const reconnect = live().reconnectByEnter;
    if (reconnect !== null) {
      if (text === "\r") reconnect();
      return;
    }
    link.send(text);
  };
  // reportToProgram は、プログラムへの報告（問い合わせへの答え、マウスの動き）を送る。Enter でつなぎ直すあいだは、受け取る
  // プログラムがもう無い。
  const reportToProgram = (text: string) => {
    if (disposed || live().reconnectByEnter !== null) return;
    link.report(text);
  };
  // sendTyped は、ユーザーが打ったものを送る。
  const sendTyped = (text: string) => {
    showNewestRows();
    send(text);
  };
  // paste を呼ぶのはどれもユーザーの貼り付けなので、いつも一番下へ戻す。
  const paste = (text: string) => {
    if (disposed) return;
    showNewestRows();
    link.send(prepareTerminalPaste(text, view.modes.bracketedPasteMode));
  };
  // ターミナルへ直接打つと、xterm.js は一番下へ戻す（scrollOnUserInput）が、指を離したあとの惰性は止めない。止めないと、
  // 次のフレームから惰性がまた古い行へ動かす。xterm.js が受け取った打鍵（onKey）と、スマホのキーボードが入力欄へ
  // 渡す字（input）で止める。onData にはプログラムへの答えも通るので、onData では止めない。
  const stopCoasting = () => touchScroll.cancel();
  const typedKeys = view.onKey(stopCoasting);
  view.textarea?.addEventListener("input", stopCoasting);
  forwardTerminalData(view, {
    replaying: output.isReplaying,
    forward: (data) => send(withModifiers(data, wiring.takeModifiers())),
    report: reportToProgram,
  });
  // 届いたものが画面に出たあと、多くても1フレームに1度呼ばれる。流し直した画面もここを通る。
  const secretPromptWatch = view.onWriteParsed(() => wiring.cursorAtSecretPrompt(asksForSecret(textBeforeCursor(view, secretPromptRowsRead))));
  // SGR（1006）なしでマウスの報告を有効にしたプログラムは、既定の形式で報告を受け取る。xterm.js はそれを
  // onData ではなくここへ渡す。
  view.onBinary((data) => link.sendBinary(data));

  link.connect();

  const terminalClipboard = attachTerminalClipboard({
    container,
    terminal: view,
    paste: (text) => {
      const inspection = inspectTerminalPaste(text);
      if (inspection.requiresConfirmation) {
        wiring.reviewPaste(text);
        return;
      }
      paste(text);
    },
    clipboard,
    coarsePointer: () => live().touch,
    settings: () => live().clipboardSettings,
    refuse: () => wiring.problem(translate("terminal.clipboardRefused")),
    nothingToPaste: () => wiring.notice(translate("terminal.pasteEmpty")),
    pasteImages: wiring.pasteImages,
    // 貼り付けの知らせを有効にしたプログラムへは、貼り付けをプログラムへの答えとして送る。reportToProgram は画面を
    // 動かさないので、ここで一番下へ戻す。
    takePaste: (items) => {
      const taken = kittyClipboard.takePaste(items);
      if (taken) showNewestRows();
      return taken;
    },
    copied: () => wiring.notice(translate("copy.done")),
    enhancedKey: (event) => encodeIntlYen(event, live().jisYenBackslash),
    sendEnhancedKey: (sequence) => {
      showNewestRows();
      link.send(sequence);
    },
    selectionIsSearchMatch: wiring.search.isSelectingMatch,
  });
  const unregisterActions = registerTerminalActions(sessionId, {
    ...shortcutHandlers,
    showNewestRows,
    openSnippetInQuickCommands: wiring.openSnippetInQuickCommands,
    terminalSearch: wiring.search.show,
    copy: terminalClipboard.copySelection,
    paste: terminalClipboard.paste,
    previousPrompt: () => prompts.jump(-1),
    nextPrompt: () => prompts.jump(1),
  });

  // スマホでキーボードを開いたときに箱を留める監視は、ターミナルの合わせ直しの監視より先に付ける（keyboardSlide.ts）。
  // 検索の欄に打っているあいだは滑らせない。見つけた行を、xterm.js は画面の真ん中へ運ぶので、上の行が隠れていると
  // 見えないことがある。
  const detachKeyboardSlide = attachKeyboardSlide(container, view, {
    enabled: () => live().touch && hasOnScreenKeyboard() && !wiring.search.hasFocus(),
  });
  const stopObservingSize = observeTerminalSize(view, container, selectionFitHold.fit);
  const stopWatchingShown = watchTerminalShown(container, (shown) => link.currentStream()?.reportShown(shown));

  return {
    view,
    fit: selectionFitHold.fit,
    send: sendTyped,
    sendKey: (key) => sendTyped(keyBarInput(key, wiring.takeModifiers(), { applicationCursorKeys: view.modes.applicationCursorKeysMode })),
    paste,
    moveCursorTo: (cell) => {
      const keys = promptCursor.arrowsTo(cell);
      if (keys !== null) send(keys);
    },
    touchStoppedScrolling: touchScroll.stoppedScrolling,
    copy,
    prompts,
    commandDisplay,
    linkUnderlines,
    ligatureDrawing: parts.ligatureDrawing,
    statusLine,
    programBackground,
    link,
    dispose: () => {
      disposed = true;
      link.close();
      stopObservingSize();
      detachKeyboardSlide();
      selectionFitHold.dispose();
      stopWatchingShown();
      typedKeys.dispose();
      view.textarea?.removeEventListener("input", stopCoasting);
      touchScroll.detach();
      rowsMotion.dispose();
      detachHeldButtonMouseModes();
      scrollbackOffset.dispose();
      detachFontZoom();
      detachShortcuts();
      unregisterActions();
      terminalClipboard.detach();
      output.dispose();
      statusLine.dispose();
      wiring.statusLineHeight(null);
      detachPromptClicks();
      detachPromptJumpKeys();
      commandDisplay.dispose();
      wiring.closeCommandCard();
      wiring.topCommand(null);
      secretPromptWatch.dispose();
      wiring.cursorAtSecretPrompt(false);
      programBackground.dispose();
      wiring.programBackground(null);
      sequences.dispose();
      terminalLinks.dispose();
      linkUnderlines.dispose();
      unbindSearch();
      parts.dispose();
      copy.release();
    },
  };
}
