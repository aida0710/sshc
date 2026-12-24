import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import type { Terminal } from "@xterm/xterm";
import { terminalSessionsApi, type TerminalSession, type TerminalSessionsApi } from "../api/terminalSessions";
import { useTranslate } from "../i18n/context";
import { useElementWidth } from "../ui/useElementWidth";
import { useStableValue } from "../ui/useStableValue";
import { claudeCodeAwaitsAnswer } from "../conversation/claudeCodeAwaitsAnswer";
import type { ConversationHistory } from "../conversation/conversationHistory";
import { ConversationImageLoaderContext } from "../conversation/ConversationImages";
import { conversationBackgroundOf } from "../conversation/conversationBackground";
import { ConversationPanel } from "../conversation/ConversationPanel";
import { standardConversationLook, type ConversationLook } from "../conversation/conversationLook";
import { claudeCodeProgram, defaultConversationTint, minimumSplitWidthPx, type ConversationView } from "../conversation/conversationView";
import { ConversationViewButton } from "../conversation/ConversationViewButton";
import { useTerminalConversation } from "../conversation/useTerminalConversation";
import type { TerminalScreen } from "../conversation/terminalScreen";
import { createRedrawWatch } from "./redrawWatch";
import { shownScreenCells, shownScreenText, waitForOutput } from "./screenWaits";
import { createConversationWatch } from "./conversationWatch";
import { useTheme } from "../theme/context";
import { displayOptions, standardTerminalDisplay, type TerminalDisplay } from "./terminalDisplay";
import { lookOptions, lookStyle, standardTerminalLook, themeWithLook, type TerminalLook } from "./terminalLook";
import { operationOptions, standardTerminalOperation, type TerminalOperation } from "./terminalOperation";
import { terminalTheme } from "./theme";
import { defaultProgramBackgroundFill, type ProgramBackgroundFill } from "./programBackground";
import { defaultTerminalIdentity, type TerminalIdentity } from "./terminalIdentity";
import { reconnectsOnEnter, sessionShowsDestination } from "./sessionStatus";
import { useTerminalFont } from "./useTerminalFont";
import { chosenFont, terminalFontStack, type TerminalFontChoice } from "./terminalFontChoice";
import { paletteForScheme } from "./themePalette";
import { customPaletteList, customPaletteOf, paletteAttributes } from "./customPalettes";
import { defaultTint } from "./appearance";
import { useBackgroundImage, type BackgroundLibrary } from "./backgroundImage";
import { attachImeKeys } from "./imeKeys";
import { withoutKittyPlaceholders } from "./kittyPlaceholderText";
import { attachSelectionOverlay } from "./selectionOverlay";
import { cellAtPoint, linkAtPoint, type ScreenPoint } from "./tappedLink";
import { useTouchTerminal } from "./touchMode";
import { createPortal, flushSync } from "react-dom";
import { KeyBar } from "./KeyBar";
import { useKeyBarLayout } from "../keybar/keyBarPresets";
import { offersDirectInput } from "../keybar/keyBarLayout";
import { useScreenInterface } from "../settings/presetInterface";
import { setDirectInput, useDirectInput } from "./useDirectInput";
import { useModifierKeys } from "./useModifierKeys";
import type { ModifierName } from "./modifierLatch";
import { terminalDisplayTitle, terminalSubtitle } from "./terminalPresentation";
import type { ExitReport } from "./stream";
import { useTouchLinkUnderlines } from "./touchLinkUnderlines";
import { TerminalLinkPopover, type TerminalLinkSelection } from "./TerminalLinkPopover";
import { LocalhostForwardNotice } from "./LocalhostForwardNotice";
import { useLocalhostLinkForwarding } from "./useLocalhostLinkForwarding";
import { TerminalQuickCommands } from "./TerminalQuickCommands";
import { TerminalOverflowMenu } from "./TerminalOverflowMenu";
import { TerminalPortForwards } from "./TerminalPortForwards";
import { useProgramProgress } from "./useProgramProgress";
import { headerProgress } from "./headerProgress";
import { TerminalProgressBar } from "./TerminalProgressBar";
import { TerminalHeader } from "./TerminalHeader";
import { defaultFontSize } from "./fontSize";
import { FontSizeTip } from "./FontSizeTip";
import { FontSizeDefaultDialog } from "./FontSizeDefaultDialog";
import { useFontSizeTip } from "./useFontSizeTip";
import { changedFilesOf } from "./changedFiles";
import { homeRelativeDirectory } from "./homeRelativeDirectory";
import { SessionDetails } from "./SessionDetails";
import { SessionDetailsButton } from "./SessionDetailsButton";
import { useSessionDetailsColumn } from "./sessionDetailsColumn";
import { useSessionDestination } from "./sessionDestination";
import { assembleTerminal, type AssembledTerminal, type TerminalLiveValues } from "./terminalAssembly";
import type { CommandBlock } from "./commandBlocks";
import { TerminalCommandCard } from "./TerminalCommandCard";
import { TerminalCommandHeader } from "./TerminalCommandHeader";
import { useCommandCard } from "./useCommandCard";
import { useTerminalPathPreview } from "./useTerminalPathPreview";
import { applyTerminalRuntimeOptions } from "./runtimeOptions";
import { Icon } from "../ui/icons";
import { keyboardOwnerProps } from "../ui/useDismissibleLayer";
import { useAndroidBackStop } from "../ui/useAndroidBackStop";
import { useTerminalSearch } from "./useTerminalSearch";
import { TerminalSearchBar } from "./TerminalSearchBar";
import { searchBarBottomInset } from "./searchScreen";
import { TerminalStatusBanners } from "./TerminalStatusBanners";
import { TerminalNoticeCard } from "./TerminalNoticeCard";
import { TerminalNoticeToast } from "./TerminalNoticeToast";
import { TerminalOfflinePill } from "./TerminalOfflinePill";
import { useOfflineCover } from "./useOfflineCover";
import { useAttachedElementHeight } from "../ui/useElementHeight";
import { TerminalNoticesButton } from "./TerminalNoticesButton";
import { useTerminalNotices } from "./useTerminalNotices";
import { terminalCardFocus } from "./terminalCardFocus";
import { useCardAnnouncement } from "./useCardAnnouncement";
import { useTerminalNoticeDismissal } from "./dismissedTerminalNotices";
import { noticeKeyPrefix } from "./terminalNotice";
import { savedConnectionOf } from "./terminalPresentation";
import { useSessionRecovery } from "./useSessionRecovery";
import { HostKeyChangeCard } from "../shell/HostKeyChangeCard";
import { useHostKeyAnswer } from "../shell/useHostKeyAnswer";
import { useHostKeyChangeReview } from "../shell/useHostKeyChangeReview";
import { type StreamLink } from "./streamLink";
import { defaultBrowserScrollbackLines } from "./browserScrollback";
import { TerminalPasteDialog } from "./TerminalPasteDialog";
import { TerminalComposer } from "./TerminalComposer";
import { useTerminalComposer } from "./useTerminalComposer";
import { usePastedImages } from "./usePastedImages";
import { terminalCommandApiFor } from "./commands/commandApi";
import { forwardApiFor } from "./forwardApi";
import { useLocalWindowsPaths } from "./useLocalWindowsPaths";
import { FilePreviewDialog } from "../sftp/FilePreviewDialog";
import type { RemotePathAction } from "../sftp/SFTPPanel";
import { mobileViewportQuery, useMediaQuery } from "../ui/useMediaQuery";
import { cursorAnimationEnabled } from "../ui/reducedMotion";
import { useReducedMotion } from "../theme/motionContext";
import { toastVisibleMs } from "../ui/ToastProvider";
import type { PaneEdge } from "../splitView/layout";
import type { HeaderDragHandlers, SplitPaneControls } from "../splitView/paneControls";
import { PaneToolbar } from "../splitView/PaneToolbar";
import { isTypingElsewhere, isTypingOutsideTerminals } from "./terminalFocus";
import { useTypingPlace } from "./useTypingPlace";
import { IconButton } from "../ui/IconButton";
import { activityRowKey } from "./sessionActivity";
import { screenPreviewOf } from "./screenPreview";
import { useScreenPreviewStore } from "./screenPreviewStoreContext";

type TerminalViewProps = {
  session: TerminalSession;
  searchShortcutActive?: boolean;
  active?: boolean;
  // inPane は、このターミナルが Terminal の画面に並ぶペインの1つかである。ペインの後ろに隠して持っている
  // セッションでは false。ペインは、ほかの画面が開いているあいだも WebGL のレンダラーを持ち続ける。戻るたびに
  // 作り直すと、画面が一瞬止まり、折り返しの違う DOM のレンダラーのマスで先に文字が描かれた。
  inPane?: boolean;
  focusRequest?: number;
  // splitPane は、分割表示に並んだペインとしての操作である。ペインが1つのときとモバイル幅では無い。
  splitPane?: SplitPaneControls | undefined;
  // headerDrag は、見出しの名前をつかんで、このセッションをほかのペインやサイドバーのワークスペースへ動かす操作である。
  headerDrag?: HeaderDragHandlers | undefined;
  onSplit?: (edge: PaneEdge) => void;
  // onRemoveFromSplit は、このセッションを、出ている分割から外す。
  onRemoveFromSplit?: () => void;
  // splitRefusal は、このセッションの edge の側に何も置けない理由である。置けるときは undefined。
  splitRefusal?: ((edge: PaneEdge) => string | undefined) | undefined;
  api?: Pick<TerminalSessionsApi, "terminalStreamTicket" | "streamPath" | "terminalSessionDirectory" | "terminalSessionConversation" | "terminalSessionConversationImage" | "attachTerminalSessionConversationImage">;
  // conversationView は、Claude Code が動いているターミナルを、どの形で出すか（設定で選んだもの）である。
  conversationView?: ConversationView;
  // conversationBackground は、チャットの後ろに背景の画像を出すか。conversationTint は、その上にかぶせる濃さ
  // （無ければ既定）。conversationBackgroundImage は、チャットの後ろに出す画像の名前（このマシンのライブラリ）で、
  // 空ならターミナルの背景の画像を出す。conversationBackgroundColor は、チャットの地の色（#rrggbb）で、空なら
  // 画面のテーマの地の色。
  conversationBackground?: boolean;
  conversationTint?: number | undefined;
  // conversationEnterSends は、PC のチャットの入力欄で Enter が送るか（そうでなければ Enter は改行し、Shift+Enter が
  // 送る）。conversationAutoLoadEarlier は、チャットを始めの側までさかのぼったとき、前の発言を自動で読み込むか。
  conversationEnterSends?: boolean;
  conversationAutoLoadEarlier?: boolean;
  conversationBackgroundImage?: string;
  conversationBackgroundColor?: string;
  // conversationLook は、チャットのフォントサイズ・幅・フォント・行間と余白（設定で選んだもの）である。
  conversationLook?: ConversationLook;
  // onScreen は、Terminal の画面が出ていて、このターミナルの実行先が選ばれているかである。そうでないあいだは、
  // 画面に出ないものを確かめ続けない。
  onScreen?: boolean;
  // offlineNoticeShown は、切れていることを TerminalOfflinePill で知らせるかである。実行先に届かないことをモーダルで
  // 言っているあいだは、同じことを2つで言わないよう false にする。
  offlineNoticeShown?: boolean;
  // engineReachable は、このターミナルのエンジンに、画面が届いているかである。届くようになると、次の再試行を待たずに
  // ターミナルをつなぎ直す。再試行の間隔は15秒まで延びるので、待つと、つながったあとも切れたように見える。
  engineReachable?: boolean;
  // onExit は、ストリームが伝えた、プログラムの終わり方を渡す。
  onExit?: (exit: ExitReport) => void;
  // onProgramStateChanged は、プログラムの進み具合（OSC 9;4）が変わったか、プログラムが何をしているか
  // （OSC 7501）を知らせたことを、ストリームが伝えたときに呼ぶ。
  onProgramStateChanged?: () => void;
  onReconnect?: () => Promise<boolean>;
  onStopReconnect?: () => Promise<boolean>;
  // onCloseSession は、このセッションを閉じる。終わったセッションの知らせ（TerminalOfflinePill）が出す。
  onCloseSession?: () => void;
  // onAnswerHostKey は、接続が尋ねている知らないホスト鍵を信頼するかに答える（hostKeyQuestion）。
  onAnswerHostKey?: (fingerprint: string, accept: boolean) => Promise<boolean>;
  // onAnswerPasswordSave は、この接続に打ち込んだパスワードを保存するかに答える（passwordSaveQuestion）。
  onAnswerPasswordSave?: (save: boolean) => Promise<boolean>;
  copyOnSelect?: boolean;
  fontSize?: number;
  // look は、カーソルと文字の描き方（terminalLook.ts）。operation は、マウスとキーボードの振る舞い
  // （terminalOperation.ts）。
  look?: TerminalLook;
  operation?: TerminalOperation;
  // display は、スクロールバー・なめらかなスクロール・フォーカスの無いペインの薄さ（terminalDisplay.ts）。
  display?: TerminalDisplay;
  rightClickPaste?: boolean;
  webgl?: boolean;
  palette?: string;
  // lightPalette は、画面のテーマがライトのあいだの配色（themePalette.ts）。空なら palette と同じ。
  lightPalette?: string;
  // fontFamily は、名前で書いたフォントの並び。空でなければ font より先に使う（terminalFontChoice.ts）。
  fontFamily?: string;
  background?: string;
  // backgroundLibrary は、background の画像を持つエンジン。
  backgroundLibrary?: BackgroundLibrary;
  tint?: number;
  // backgroundColor は、配色の地の色の代わりに使う色（#rrggbb）。空なら配色の地の色。
  backgroundColor?: string;
  font?: string;
  onOpenRemotePath?: (alias: string, path: string, action: RemotePathAction) => void;
  // onOpenSnippet は、クイックコマンドで選んだスニペットを Snippets の画面で開く。
  onOpenSnippet?: ((id: string) => void) | undefined;
  // onOpenNavigation は、スマホの上のバーからサイドバーを開く。スマホでは、このバーがアプリの見出しの代わりになる。
  onOpenNavigation?: (() => void) | undefined;
  // onOpenSessionOverview は、上のバーの名前を押したときに、セッションの全体表示を開く。スマホの縦の組み方でだけ
  // 渡す。sessionOverviewOrigin は、画面に出ているセッションのターミナルの枠を指す。全体表示は、その枠と
  // タイルのあいだで縮めたり広げたりする。
  onOpenSessionOverview?: (() => void) | undefined;
  sessionOverviewOrigin?: RefObject<HTMLDivElement | null> | undefined;
  osc52Enabled?: boolean;
  // vpnProfile は、この接続が通るVPNルートの名前である。空なら通らない。
  vpnProfile?: string;
  // runTarget は、このセッションが動いているエンジンの SSH の別名である。このマシンで動いていれば undefined。
  // クイックコマンドとポート転送は、そのエンジンへ送る。パスを SFTP で開く操作は、このマシンから同じ行き先に
  // 届くときだけ出す。
  runTarget?: string;
  scrollbackLines?: number;
  onOsc52Change?: (enabled: boolean) => void | Promise<void>;
  onForwardsChanged?: () => void | Promise<void>;
  jisYenBackslash?: boolean;
  // composerEnterSends: スマホの入力欄で Enter が送る。そうでなければ Enter は改行する。
  composerEnterSends?: boolean;
  // ligatures は、-> や != のような並びを、フォントの合字で描く。
  ligatures?: boolean;
  // statusLine は、プログラムが出す VT320 のステータス行（statusLine.ts）を出す。オフのときは、そこに書かれた
  // ものも画面に出さない。
  statusLine?: boolean;
  // シェル統合（OSC 133）があるときの、各コマンドの左の印（commandGutter.ts）、出力をスクロールしているあいだ
  // 上に出しておくコマンド、スクロールバーの印。
  commandMarks?: boolean;
  stickyCommand?: boolean;
  commandScrollbarMarks?: boolean;
  // programBackgroundFill は、プログラムが塗った背景色を余白にも使うか（programBackground.ts）。
  // programBackgroundHeader は、そのあいだ PC のヘッダーも同じ色にするか。
  programBackgroundFill?: ProgramBackgroundFill;
  programBackgroundHeader?: boolean;
  // terminalIdentity は、中のプログラムに伝えるターミナルの名前（terminalIdentity.ts）。
  terminalIdentity?: TerminalIdentity;
};

// ステータス行は、画面からちょうど1行を取る。その行の上下の余白（index.css）は、文字の無い、画面の最後の行の
// 下の余白に重なる。
const statusLinePadding = "0.5rem";

// リンクのポップオーバーは、押したリンクを隠さないよう、ポインターの少し右下に開く。
const linkPopoverOffsetPx = 8;

export function TerminalView({
  session,
  searchShortcutActive,
  active = true,
  inPane = true,
  focusRequest,
  splitPane,
  headerDrag,
  onSplit,
  onRemoveFromSplit,
  splitRefusal,
  api = terminalSessionsApi,
  conversationView = "terminal",
  conversationBackground = true,
  conversationTint,
  conversationEnterSends = true,
  conversationAutoLoadEarlier = true,
  conversationBackgroundImage = "",
  conversationBackgroundColor = "",
  conversationLook = standardConversationLook,
  onScreen = true,
  offlineNoticeShown = true,
  engineReachable = true,
  onExit,
  onProgramStateChanged,
  onReconnect,
  onStopReconnect,
  onCloseSession,
  onAnswerHostKey,
  onAnswerPasswordSave,
  copyOnSelect = true,
  fontSize,
  look: givenLook = standardTerminalLook,
  operation: givenOperation = standardTerminalOperation,
  display: givenDisplay = standardTerminalDisplay,
  rightClickPaste = true,
  webgl: webglEnabled = true,
  palette: chosenPalette,
  lightPalette = "",
  font,
  fontFamily = "",
  background,
  backgroundLibrary = "thisMachine",
  tint,
  backgroundColor = "",
  onOpenRemotePath,
  onOpenSnippet,
  onOpenNavigation,
  onOpenSessionOverview,
  sessionOverviewOrigin,
  osc52Enabled: initialOsc52Enabled = false,
  vpnProfile = "",
  runTarget,
  scrollbackLines = defaultBrowserScrollbackLines,
  onOsc52Change,
  onForwardsChanged,
  jisYenBackslash = false,
  composerEnterSends = false,
  ligatures = false,
  statusLine: statusLineEnabled = true,
  commandMarks = true,
  stickyCommand = true,
  commandScrollbarMarks = true,
  programBackgroundFill = defaultProgramBackgroundFill,
  programBackgroundHeader = true,
  terminalIdentity = defaultTerminalIdentity,
}: TerminalViewProps) {
  const t = useTranslate();
  const { resolved, scheme } = useTheme();
  // 配色は、画面のテーマがライトのあいだ、ライト用に選んだものに替わる。
  const shownPaletteName = paletteForScheme({ palette: chosenPalette ?? "", lightPalette, scheme });
  const palette = shownPaletteName === "" ? undefined : shownPaletteName;
  // 自作の配色は、この画面のマシンの一覧から読む。一覧が変わると、配色の色の変数も変わる。
  const customPalettes = customPaletteList.useList().presets;
  const customPalette = customPaletteOf(customPalettes, shownPaletteName);
  const shownPalette = paletteAttributes(shownPaletteName, customPalettes);
  const reducedMotion = useReducedMotion();
  // 設定のオブジェクトは描くたびに作り直されるので、中身が変わったときだけ、開いているターミナルへ当て直す。
  const look = useStableValue(givenLook);
  const operation = useStableValue(givenOperation);
  const display = useStableValue(givenDisplay);
  const mobile = useMediaQuery(mobileViewportQuery);
  const touchTerminal = useTouchTerminal();
  // ターミナルをタップしてもキーボードを開かず、キーバーのボタンでだけ開く設定。キーバーと入力欄はスマホの組み方に
  // しか出ないので、タッチの PC の大きさの画面では、今までどおりタップで開く。
  const keyboardFromButtonOnly = useScreenInterface().openKeyboardManually === true && mobile;
  const touchLinkUnderlines = useTouchLinkUnderlines();
  const everyLinkUnderlined = touchTerminal && touchLinkUnderlines;
  const resolvedFontSize = fontSize ?? defaultFontSize;
  // zoomedFontSize は、つまむ操作か Ctrl とホイールが、設定の大きさ（base）の上にこのターミナルへ与えた大きさで
  // ある。この画面だけのもので、保存しない。設定の大きさが変わったら、また設定に従う。
  const [zoomedFontSize, setZoomedFontSize] = useState<{ base: number; size: number } | null>(null);
  const shownFontSize = zoomedFontSize !== null && zoomedFontSize.base === resolvedFontSize ? zoomedFontSize.size : resolvedFontSize;
  // 大きさを変える操作（つまむ、Ctrl とホイール、ショートカット、コマンド検索）はどれも zoom を通るので、ティップは
  // ここで出す。設定の大きさが変わっただけのときは通らず、出ない。
  const fontSizeTip = useFontSizeTip();
  const showFontSizeTip = fontSizeTip.show;
  const zoom = useCallback((zoomed: { base: number; size: number } | null) => {
    setZoomedFontSize(zoomed);
    showFontSizeTip();
  }, [showFontSizeTip]);
  // fontSizeToMakeDefault は、ティップの［既定にする］で、設定の大きさにしてよいかを確かめている大きさである。
  // 確かめていなければ null。
  const [fontSizeToMakeDefault, setFontSizeToMakeDefault] = useState<number | null>(null);
  const fontChoice = useStableValue<TerminalFontChoice>({ name: font ?? "", family: fontFamily });
  const resolvedFontFamily = useTerminalFont(fontChoice, { size: shownFontSize, weight: look.fontWeight, boldWeight: look.fontWeightBold });
  const host = useRef<HTMLDivElement>(null);
  const statusLineHost = useRef<HTMLDivElement>(null);
  // shownStatusLineHeight は、プログラムが出す VT320 のステータス行（statusLine.ts）の高さである。出ていなければ
  // null。行を画面の下に描くのは設定がオンのときだけで、行への書き込みはどちらでも受ける。
  const [shownStatusLineHeight, setStatusLineHeight] = useState<number | null>(null);
  const statusLineHeight = statusLineEnabled ? shownStatusLineHeight : null;
  const region = useRef<HTMLElement>(null);
  const backgroundURL = useBackgroundImage(background ?? "", backgroundLibrary);
  const backgroundConfigured = (background ?? "") !== "";
  const hasBackground = backgroundURL !== "";
  // チャットの画像は、画面が読むプリセット（このマシンのもの）が選ぶ。選んでいなければ、ターミナルの画像を出す。
  const ownConversationImageURL = useBackgroundImage(conversationBackground ? conversationBackgroundImage : "", "thisMachine");
  const conversationImage = !conversationBackground ? "" : conversationBackgroundImage === "" ? backgroundURL : ownConversationImageURL;
  // 配色は画面の要素ごとに地の色（--ui-term-bg）を置くので、選んだ色は、それを読む要素のそれぞれに置く。
  const chosenBackgroundColor = backgroundColor === "" ? {} : { "--ui-term-bg": backgroundColor } as CSSProperties;
  // assembled は組み立てたターミナル（terminalAssembly.ts）、terminal はその xterm.js である。組み立てる前と
  // 片付けたあとは null。
  const assembled = useRef<AssembledTerminal | null>(null);
  const screenPreviews = useScreenPreviewStore();
  // conversationWatch は、会話が変わったことの知らせを、今のストリームで受け取る。組み立て直しても作り直さない。
  const [conversationWatch] = useState(() => createConversationWatch(() => assembled.current?.link.currentStream() ?? null));
  // redrawWatch は、画面を描き直した知らせを、今のターミナルから受け取る。これも組み立て直しても作り直さない。
  const [redrawWatch] = useState(createRedrawWatch);
  const terminal = useRef<Terminal | null>(null);
  // reloads は、［ターミナルを再読み込み］を押した回数である。変わると、ターミナルを組み立て直す。
  const [reloads, setReloads] = useState(0);
  const [problem, setProblem] = useState("");
  const [link, setLink] = useState<StreamLink>({ phase: "connecting", attempt: 1 });
  useEffect(() => {
    if (engineReachable) assembled.current?.link.attachIfWaiting();
  }, [engineReachable]);
  const recovery = useSessionRecovery({
    onReconnect,
    onStopReconnect,
    onReconnected: () => assembled.current?.link.connect(),
  });
  // reconnectByEnter は、エンジンの行が Enter でつなぎ直すと言っているあいだの、つなぎ直す操作である。キーが
  // セッションへ届くあいだは null。
  const reconnectByEnter = reconnectsOnEnter(session) ? recovery.reconnect ?? null : null;
  const hostKeyAnswer = useHostKeyAnswer(onAnswerHostKey);
  // 閉じた枠は、ほかの区画へ移って戻っても閉じたままにする。スマホでは、ほかの知らせと同じく自分からは開かない。
  const hostKeyReviewDismissal = useTerminalNoticeDismissal(
    session.hostKeyChange === undefined ? null : `${noticeKeyPrefix(session.id)}host-key-change:${session.hostKeyChange.fingerprint}`,
  );
  const hostKeyReview = useHostKeyChangeReview({
    change: session.hostKeyChange, opensByItself: !mobile && !hostKeyReviewDismissal.dismissed,
    onClose: hostKeyReviewDismissal.dismiss, onRemoved: () => recovery.reconnect?.(),
  });
  const savedConnection = savedConnectionOf(session);
  const notices = useTerminalNotices({
    session,
    problem,
    link,
    answersHostKey: hostKeyAnswer.answer !== undefined,
    mobile,
  });
  // drawnLive は、リンクがつながっているときの形で画面が描かれているか（上に「接続中」の帯が無いか）である。
  // 下の layout effect が書く。
  const drawnLive = useRef(false);
  const commandCard = useCommandCard();
  // topCommand は、プロンプトが上に隠れているあいだ、その出力が画面の上を占めているコマンドである。
  const [topCommand, setTopCommand] = useState<CommandBlock | null>(null);
  const [osc52Enabled, setOsc52Enabled] = useState(initialOsc52Enabled);
  const [terminalNotice, setTerminalNotice] = useState("");
  const [pendingPaste, setPendingPaste] = useState<{
    sessionId: string;
    raw: string;
    // スマホの入力欄から来た文字である。送ったあとに Enter を続け、欄を空にする。
    fromComposer?: boolean;
  } | null>(null);
  const allowWindowsPaths = useLocalWindowsPaths(session.kind, runTarget);
  const [currentDirectory, setCurrentDirectory] = useState("");
  const detailsColumn = useSessionDetailsColumn();
  const destination = useSessionDestination(session);
  // programBackground は、余白に使うプログラムの背景色（#rrggbb）である。使わないあいだは null。
  const [programBackground, setProgramBackground] = useState<string | null>(null);
  const {
    progress: programProgress,
    apply: applyProgramProgress,
    clear: clearProgramProgress,
  } = useProgramProgress(() => onProgramStateChanged?.());

  // 組み立てたターミナルが、呼ばれた時点で読む値である（TerminalLiveValues）。描くたびに最新の値を入れる。
  // ターミナルが読む設定を足すときは、ここと型に足す。
  const liveValues: TerminalLiveValues = {
    session,
    t,
    active,
    inPane,
    touch: touchTerminal,
    everyLinkUnderlined,
    allowWindowsPaths,
    shownFontSize,
    settingsFontSize: resolvedFontSize,
    reducedMotion,
    look,
    operation,
    display,
    clipboardSettings: { copyOnSelect, rightClickPaste },
    osc52Enabled,
    jisYenBackslash,
    commandMarks,
    commandScrollbarMarks,
    programBackgroundFill,
    terminalIdentity,
    reconnectByEnter,
    onExit,
    onProgramStateChanged,
  };
  const live = useRef(liveValues);
  live.current = liveValues;

  const [quickCommandsOpen, setQuickCommandsOpen] = useState(false);
  const [quickCommandSelection, setQuickCommandSelection] = useState("");
  // quickCommandSnippet は、クイックコマンドを開いたときに選んでおくスニペットの id である。決まっていなければ ""。
  const [quickCommandSnippet, setQuickCommandSnippet] = useState("");
  // パネルは、「…」のメニューかショートカットで開いたときに選んでいた文字から始まる。
  function openQuickCommands() {
    openSnippetInQuickCommands("");
  }
  function openSnippetInQuickCommands(snippetId: string) {
    setQuickCommandSnippet(snippetId);
    setQuickCommandSelection(withoutKittyPlaceholders(terminal.current?.getSelection() ?? ""));
    setQuickCommandsOpen(true);
  }
  const [overflowOpen, setOverflowOpen] = useState(false);
  const overflowTrigger = useRef<HTMLButtonElement>(null);
  const [portForwardsOpen, setPortForwardsOpen] = useState(false);
  const [linkSelection, setLinkSelection] = useState<TerminalLinkSelection | null>(null);
  const pathPreview = useTerminalPathPreview({
    session,
    api,
    terminal,
    currentDirectory,
    allowWindowsPaths,
    onOpenRemotePath,
    notice: setTerminalNotice,
  });
  const previewLinkedPath = pathPreview.previewLinkedPath;
  const forwardApi = useMemo(() => forwardApiFor(runTarget), [runTarget]);
  const localhostLinks = useLocalhostLinkForwarding({ session, runTarget, api: forwardApi, onForwardsChanged });

  const { modifiers, tap: tapModifier, takeModifiers } = useModifierKeys();
  const keyBarLayout = useKeyBarLayout();
  // 直接入力が続くのは、キーバーに切り替えのキーがあるあいだだけである。そのキーの無いプリセットでは、
  // 入力欄が隠れたまま戻せなくなる。
  const directInput = useDirectInput() && offersDirectInput(keyBarLayout);
  const composer = useTerminalComposer({
    session,
    runTarget: runTarget ?? null,
    link,
    reconnect: reconnectByEnter,
    bracketedPaste: () => terminal.current?.modes.bracketedPasteMode ?? false,
    sendInput: (text) => assembled.current?.send(text),
    sendPaste: (text) => assembled.current?.paste(text),
    confirmPaste: (text) => setPendingPaste({ sessionId: session.id, raw: text, fromComposer: true }),
    notice: setTerminalNotice,
  });
  const regionWidth = useElementWidth(region);
  const splitFits = !mobile && regionWidth >= minimumSplitWidthPx;
  // conversationScreen は、チャットからの操作が読むターミナルの画面である。描画のたびに作り直さない。画面が変わるまで
  // 待つ処理が、作り直されるたびに待ち直さないためである。
  const conversationScreen = useMemo<TerminalScreen>(() => ({
    redrawn: (limitMs, until) => {
      const view = assembled.current?.view;
      return view === undefined ? Promise.resolve(false) : waitForOutput(view, limitMs, until);
    },
    watchRedraws: redrawWatch.watch,
    shownText: () => {
      const view = assembled.current?.view;
      return view === undefined ? "" : shownScreenText(view);
    },
    shownCells: () => {
      const view = assembled.current?.view;
      return view === undefined ? [] : shownScreenCells(view);
    },
    columns: () => assembled.current?.view.cols ?? 0,
  }), [redrawWatch]);
  const conversation = useTerminalConversation({
    api,
    session,
    shown: inPane && onScreen,
    splitFits,
    chosenView: conversationView,
    composer,
    conversationNotices: conversationWatch,
    screen: conversationScreen,
    sendInput: (text) => assembled.current?.send(text),
    sendPaste: (text) => assembled.current?.paste(text),
    sendKey: (key) => assembled.current?.sendKey(key),
    notice: setTerminalNotice,
  });
  const pasteImages = usePastedImages({
    claudeCode: {
      attach: (image) => api.attachTerminalSessionConversationImage(session.id, image),
      screen: conversationScreen,
      sendPaste: (text) => assembled.current?.paste(text),
      asking: session.programStatus?.app === claudeCodeProgram && claudeCodeAwaitsAnswer(session.programStatus),
    },
    notice: setTerminalNotice,
  });
  // スマホのチャットは、キーバーといつもの入力欄の上に重なり、自分の入力欄を出す。
  const phoneConversation = mobile && conversation.view === "conversation";
  // chatCoversTerminal は、チャットだけを出していて、ターミナルがその後ろに隠れているかである。ターミナルの右下も隠れるので、
  // 知らせはチャットの入力欄の上に出す。
  const chatCoversTerminal = conversation.conversation !== null && conversation.view === "conversation";
  // previewUnderChat は、スマホでチャットがターミナルを覆っているか。全体表示は、覆われたターミナルの枠と
  // タイルのあいだを動かさない（見ているチャットから、隠れていたターミナルへ急に変わるため）。
  const previewUnderChat = useRef(false);
  previewUnderChat.current = mobile && chatCoversTerminal;
  const typingPlace = useTypingPlace({ terminal, chatCoversTerminal, active, touch: touchTerminal });
  const searchBottomInset = useRef<number | null>(null);
  const search = useTerminalSearch({
    shortcutActive: searchShortcutActive,
    covered: chatCoversTerminal,
    onOpenRefused: () => setTerminalNotice(t("terminal.searchBehindChat")),
    region,
    bottomInset: searchBottomInset,
    returnFocus: typingPlace.focus,
  });
  useAndroidBackStop({ open: search.open && active, close: search.close });
  const composerField = composer.fieldRef;
  const { setCursorAtSecretPrompt } = composer;

  useEffect(() => {
    setOsc52Enabled(initialOsc52Enabled);
    setCurrentDirectory("");
    clearProgramProgress();
    setPendingPaste(null);
  }, [clearProgramProgress, initialOsc52Enabled, session.id, session.state]);

  // 終わったと出していたセッションが、ここでの操作なしにつなぎ直された（ほかのブラウザが再接続した）ら、
  // 新しいシェルの出力を受け取り直す。
  const shownAsEnded = useRef(session.state === "exited");
  useEffect(() => {
    if (shownAsEnded.current && session.state !== "exited") assembled.current?.link.attachAfterExit();
    shownAsEnded.current = session.state === "exited";
  }, [session.state]);

  useEffect(() => {
    if (terminalNotice === "") return;
    const timer = window.setTimeout(() => setTerminalNotice(""), toastVisibleMs);
    return () => window.clearTimeout(timer);
  }, [terminalNotice]);

  // ファイルのパスは、メニューを挟まずにプレビューを開く。そのファイルにできるほかの操作は、プレビューの「…」に
  // ある。URL と、ここでは読めないファイルのパスは、メニューを開く。
  const selectLinkAt = useCallback((link: TerminalLinkSelection["link"], point: ScreenPoint) => {
    const preview = previewLinkedPath.current;
    if (link.kind !== "url" && preview !== null) {
      preview(link.target);
      return;
    }
    setLinkSelection({ link, x: point.clientX + linkPopoverOffsetPx, y: point.clientY + linkPopoverOffsetPx });
  }, [previewLinkedPath]);

  // 修飾キーを押したままのクリックは、URL をすぐ開く。別のマシンの localhost のリンクは、設定で「毎回聞く」なら
  // メニューで開き方を選ばせ、そうでなければ転送してから開く（useLocalhostLinkForwarding）。
  const { openingOf: localhostLinkOpening, open: openLocalhostLink } = localhostLinks;
  const openLinkAt = useCallback((link: TerminalLinkSelection["link"], point: ScreenPoint) => {
    const opening = localhostLinkOpening(link.target);
    if (opening === "ask") {
      selectLinkAt(link, point);
      return;
    }
    openLocalhostLink(link.target, opening === "forward" ? "forwarded" : "direct");
  }, [localhostLinkOpening, openLocalhostLink, selectLinkAt]);

  // ターミナルはセッションごとに1度だけ組み立てる（terminalAssembly.ts）。設定・関数・翻訳は live を通して
  // 読まれるか、下の effect が当て直すので、アドオンと WebSocket を作り直さない。［ターミナルを再読み込み］では、
  // 描画かストリームがおかしくなった組み立てを残さないよう、すべて作り直す。新しいストリームは続きの位置を
  // 持たないので、エンジンが画面と残っている出力を送り直す。
  useEffect(() => {
    const container = host.current;
    if (container === null) return;
    const built = assembleTerminal({
      container,
      live: () => live.current,
      start: {
        api,
        backgroundImage: backgroundConfigured,
        backgroundLoaded: hasBackground,
        fontFamily: resolvedFontFamily,
        scrollback: scrollbackLines,
        webgl: webglEnabled,
        ligatures,
      },
      wiring: {
        link: setLink,
        notice: setTerminalNotice,
        problem: setProblem,
        directory: setCurrentDirectory,
        progress: applyProgramProgress,
        statusLineHeight: setStatusLineHeight,
        topCommand: setTopCommand,
        pointCommand: commandCard.point,
        leaveCommand: commandCard.leave,
        closeCommandCard: commandCard.close,
        cursorAtSecretPrompt: setCursorAtSecretPrompt,
        programBackground: setProgramBackground,
        reviewPaste: (text) => setPendingPaste({ sessionId: session.id, raw: text }),
        dropPasteReview: () => setPendingPaste(null),
        pasteImages,
        zoom,
        selectLink: selectLinkAt,
        openLink: openLinkAt,
        openQuickCommands,
        openSnippetInQuickCommands,
        takeModifiers,
        search,
        // チャットの入力欄は、同じ画面の中にあっても、ターミナルとは別の打つ場所である。
        typingElsewhere: () => isTypingElsewhere(region.current) || document.activeElement === typingPlace.chatField.current,
        takeFocus: typingPlace.focus,
        linkDrawnLive: () => drawnLive.current,
        conversation: conversationWatch,
      },
    });
    assembled.current = built;
    terminal.current = built.view;
    const stopFollowingRedraws = redrawWatch.follow(built.view);
    // 全体表示の縮小画面のために、画面を読む関数を置く。片付けるときは、ターミナルを壊す前に最後の画面を残す。
    const releasePreview = screenPreviews?.register(activityRowKey({ runTarget: runTarget ?? null, session }), () => ({ ...screenPreviewOf(built.view), underChat: previewUnderChat.current }));
    return () => {
      releasePreview?.();
      stopFollowingRedraws();
      built.dispose();
      assembled.current = null;
      terminal.current = null;
    };
    // セッション・api・背景の有無・WebGL・再読み込みの回数以外の値が変わっても、組み立て直さない。
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [session.id, api, backgroundConfigured, webglEnabled, reloads]);

  // ターミナルを組み立てる effect のあとに宣言し、同じ値をキーにするので、新しいターミナルごとに付け直す。
  // タッチとマウスの切り替えで変わるのはここだけで、接続は変わらない。
  useEffect(() => {
    const container = host.current;
    const view = terminal.current;
    if (!touchTerminal || container === null || view === null) return;
    const releaseImeKeys = attachImeKeys({ container, textarea: view.textarea ?? container });
    const detachOverlay = attachSelectionOverlay(container, view, {
      // 押した字のリンクと、打っている行のマスは、指が触れたときの画面で決める（selectionOverlay の tapAt）。
      tapAt: (point) => {
        const link = linkAtPoint(view, point, live.current.allowWindowsPaths);
        const cell = link === null ? cellAtPoint(view, point) : null;
        return () => {
          if (link !== null) {
            selectLinkAt(link, point);
            return true;
          }
          // 打っている行を押すと、カーソルもそこへ動く。その場所で打てるよう、キーボードも上げる。
          if (cell !== null) assembled.current?.moveCursorTo(cell);
          return false;
        };
      },
      // スマホは入力欄に打つ。日本語は、送る前にそこで変換する。キーバーの Ctrl や Alt を付けて打つキーは、
      // ターミナルが受け取る（下の holdModifier）。
      typingTarget: () => composerField.current ?? view,
      stoppedScrolling: () => assembled.current?.touchStoppedScrolling() === true,
      tapOpensKeyboard: !keyboardFromButtonOnly,
    });
    assembled.current?.fit();
    return () => {
      releaseImeKeys();
      detachOverlay();
    };
  }, [touchTerminal, keyboardFromButtonOnly, selectLinkAt, composerField, session.id, api, backgroundConfigured, webglEnabled, reloads]);

  // セッションを出す（開く、選ぶ、ほかを閉じて残った）と、そのセッションの打つ場所（ターミナルか、チャットの入力欄）に
  // フォーカスする。タッチのターミナルはそのままにする。フォーカスするとソフトウェアキーボードが上がる。キーボードは、
  // ターミナルを押したときだけ上がる。
  const focusRequestAtMount = useRef(focusRequest);
  const focusTypingPlace = typingPlace.focus;
  useEffect(() => {
    if (focusRequest === undefined || !live.current.active || live.current.touch || region.current?.contains(document.activeElement)) return;
    // 開く操作から画面が出るまでには間がある（この画面のコードの読み込みなど）。そのあいだに、ユーザーがほかの欄に
    // 打ち始めていたら（開いた直後にサイドバーで名前を変える）、打っている文字がシェルへ行かないよう、取らない。
    if (focusRequest === focusRequestAtMount.current && isTypingOutsideTerminals()) return;
    focusTypingPlace();
  }, [focusRequest, focusTypingPlace]);

  useEffect(() => {
    if (terminal.current === null || host.current === null) return;
    terminal.current.options.theme = themeWithLook(terminalTheme(host.current, hasBackground), look);
    assembled.current?.programBackground.themeReplaced();
  }, [resolved, palette, customPalette, hasBackground, backgroundColor, look]);

  useEffect(() => {
    assembled.current?.programBackground.refresh();
  }, [programBackgroundFill]);

  // タッチのターミナルは、プリセットがオフにしていなければ、すべてのリンクに下線を引く。Windows のパスは、
  // エンジンが Windows で動いていると分かったあとにリンクになる。
  useEffect(() => {
    assembled.current?.linkUnderlines.refresh();
  }, [everyLinkUnderlined, allowWindowsPaths]);

  // コマンドのマーカーは、その設定とテーマの色に従う。
  const { pointed: pointedCommand, close: closeCommandCard } = commandCard;
  useEffect(() => {
    assembled.current?.commandDisplay.refresh();
    if (!commandMarks) closeCommandCard();
  }, [commandMarks, commandScrollbarMarks, resolved, palette, customPalette, closeCommandCard]);

  useEffect(() => {
    if (terminal.current === null) return;
    terminal.current.options.fontFamily = resolvedFontFamily;
    assembled.current?.fit();
  }, [resolvedFontFamily]);

  // ペインから外れた（後ろに持っている）セッションは、画面が隠れているあいだでも、WebGL のレンダラーを返す。
  useEffect(() => {
    assembled.current?.fit();
  }, [inPane]);

  // ストリームは、リンクがつながると同時に付く。そのとき、「接続中」の帯がまだ画面の上の1〜2行を取っている。
  // そこで測った大きさのあとに、帯が消えた正しい大きさが続くと、シェルや全画面のプログラムが2度描き直す。
  // layout effect は、React が帯の無い画面を描いたあとに走る。
  useLayoutEffect(() => {
    drawnLive.current = link.phase === "live";
    if (drawnLive.current) assembled.current?.fit();
  }, [link.phase]);

  useEffect(() => {
    assembled.current?.ligatureDrawing?.set(ligatures);
  }, [ligatures]);

  useEffect(() => {
    if (statusLineHeight !== null && statusLineHost.current !== null) assembled.current?.statusLine.open(statusLineHost.current);
  }, [statusLineHeight]);

  useEffect(() => {
    if (terminal.current === null) return;
    const changed = applyTerminalRuntimeOptions(terminal.current.options, {
      ...lookOptions(look, session.state !== "exited" && cursorAnimationEnabled(reducedMotion)),
      ...operationOptions(operation),
      ...displayOptions(display, reducedMotion),
      fontSize: shownFontSize,
      scrollback: scrollbackLines,
    });
    if (changed.refit) assembled.current?.fit();
  }, [shownFontSize, reducedMotion, scrollbackLines, session.state, look, operation, display]);

  // 余白は CSS で .xterm に付けるので、xterm.js は変わったことを知らない。変わったら、行と列の数を合わせ直す。
  useEffect(() => {
    assembled.current?.fit();
  }, [look.padding]);

  const displayTitle = terminalDisplayTitle(session);
  const subtitle = terminalSubtitle(session, t, runTarget ?? null);
  // Ctrl と Alt は、ターミナルに打つ次のキーに効く。入力欄に打っている最中に押すと、キーボードを上げたまま、
  // 打つ先をターミナルへ移す。閉じているキーボードは閉じたままにする。そのとき、キーバーはすでにフォーカスを
  // 手放している（keepKeyboardAsIs）。
  function holdModifier(name: ModifierName) {
    if (modifiers[name] === "off" && document.activeElement === composerField.current) terminal.current?.focus();
    tapModifier(name);
  }

  // switchDirectInput は、開いているキーボードを開いたまま、スマホの打つ先を切り替える。フォーカスは入力欄から
  // ターミナルへ移るか、入力欄へ戻る。戻るときは、フォーカスを受け取れるよう、先に入力欄を出す（flushSync）。
  function switchDirectInput() {
    if (!directInput) {
      if (document.activeElement === composerField.current) terminal.current?.focus();
      setDirectInput(true);
      composer.forgetSecret();
      return;
    }
    const typingInTerminal = terminal.current?.textarea !== undefined && document.activeElement === terminal.current.textarea;
    flushSync(() => setDirectInput(false));
    if (typingInTerminal) composerField.current?.focus();
  }

  // showKeyboard は、キーバーのキーボードのボタンから、打つ先（入力欄か、直接入力のときはターミナル）にフォーカスして
  // キーボードを開く。
  function showKeyboard() {
    (composerField.current ?? terminal.current)?.focus();
  }

  function resumeProgram(command: string) {
    assembled.current?.send(`${command}\r`);
    typingPlace.focus();
  }

  const offline = useOfflineCover(session, link);
  const offlinePillShown = offlineNoticeShown || offline.cover === null;
  const noticesOverChat = useAttachedElementHeight();
  const searchBarBottom = searchBarBottomInset({
    card: hostKeyReview.reviewed !== null || (notices.card !== null && notices.cardShown),
    pill: offlinePillShown && (offline.cover !== null || offline.restored),
  });
  searchBottomInset.current = searchBarBottom;
  // PC のヘッダーは、ターミナルだけを出しているあいだ、余白と同じプログラムの背景色にする。チャットを出しているときは、
  // ヘッダーの下がターミナルだけではないので、色を合わせない。スマホのヘッダーはアプリの上のバーで、ターミナルの
  // カードとは間が空いているので、合わせても1色のペインには見えない。
  const headerProgramBackground = programBackgroundHeader && !mobile && (conversation.conversation === null || conversation.view === "terminal")
    ? programBackground
    : null;
  // スマホの知らせは、ユーザーが［お知らせ］のボタンで開いたときにだけ出る。
  const cardSurroundings = { active, openedByPerson: mobile, typingPlace };
  const cardAnnouncement = useCardAnnouncement({ shownCard: notices.cardShown ? notices.card : null, cardFrameRef: notices.cardFrameRef, active });
  // 変わったホスト鍵を確かめる枠は、終わったことを言う知らせの代わりに同じ場所へ出す。同じことを2つで言わない。
  const offlinePill = (placement: "top" | "bottom") => hostKeyReview.reviewed !== null ? (
    <div className={`pointer-events-none absolute inset-x-3 z-40 flex justify-center mobile-layout:inset-x-2 ${placement === "top" ? "top-3" : "bottom-3"}`}>
      <HostKeyChangeCard change={hostKeyReview.reviewed} review={hostKeyReview}
        focus={terminalCardFocus("host-key-change", cardSurroundings)} />
    </div>
  ) : !offlinePillShown ? null : (
    <TerminalOfflinePill
      state={offline}
      session={session}
      placement={placement}
      recovery={recovery}
      onReviewHostKey={hostKeyReview.open}
      onLinkNow={() => assembled.current?.link.connect()}
      onLinkStop={() => assembled.current?.link.stopRetrying()}
      onCloseSession={onCloseSession}
    />
  );

  const statusBanners = (
    <TerminalStatusBanners
      session={session}
      problem={problem}
      link={link}
      recovery={recovery}
      hostKeyAnswer={hostKeyAnswer}
      onResumeProgram={resumeProgram}
      giveBackFocus={typingPlace.focus}
      hiddenRows={notices.stripHiddenRows}
    />
  );

  // browseDirectory は、作業フォルダを SFTP で開く。保存した接続で開いていて、シェルがフォルダを知らせたときだけ使える。
  const browseDirectory = savedConnection !== undefined && currentDirectory !== "" && onOpenRemotePath !== undefined
    ? () => onOpenRemotePath(savedConnection, currentDirectory, "browse")
    : undefined;

  // noticesOverScreen は、ユーザーに尋ねるカードと、スマホの帯である。チャットがターミナルを覆っているあいだは、チャットの
  // 後ろに隠れず、チャットの入力欄とも重ならないように、チャットの上の端に並べる。会話は、その下から始める
  // （ConversationPanel の topInset）。PC では、チャットとターミナルを切り替えても同じ要素のままにする。作り直すと、
  // カードがフォーカスを取り直すためである。
  const noticesOverScreen = (
    <div ref={noticesOverChat.attach} className={chatCoversTerminal ? "pointer-events-none absolute inset-x-0 top-0 z-40" : "contents"}>
      {notices.stripShown ? (
        // ターミナルの上に足すのではなく、上の端に重ねる。ターミナルは行数を保ち、プログラムは描き直さない。
        <div ref={notices.stripRef} tabIndex={-1} className={`bg-canvas shadow-float outline-none ${chatCoversTerminal ? "pointer-events-auto" : "absolute inset-x-0 top-0 z-20"}`}>
          {statusBanners}
        </div>
      ) : null}
      {notices.card === null || !notices.cardShown ? null : (
        // ターミナルの下のほうに出す。最後の行を読んだあと、ユーザーの目はそこにある。同じことは、上の帯も伝え続ける。
        <div ref={notices.cardFrameRef} className={`pointer-events-none flex justify-center ${chatCoversTerminal
          ? "px-3 pt-3 mobile-layout:px-2 mobile-layout:pt-2"
          : "absolute inset-x-3 bottom-3 z-20 mobile-layout:inset-x-2 mobile-layout:bottom-2"}`}>
          <TerminalNoticeCard
            // 新しい知らせは新しいカードで出し、フォーカスを取るかも決め直す。
            key={notices.card.key}
            notice={notices.card}
            session={session}
            hostKeyWasRemoved={session.hostKeyQuestion !== undefined && hostKeyReview.removedKeyOf(session.hostKeyQuestion)}
            hostKeyAnswer={hostKeyAnswer}
            notificationPermission={notices.notificationPermission}
            focus={terminalCardFocus(notices.card.kind, cardSurroundings)}
            onAnswerPasswordSave={onAnswerPasswordSave}
            onDismiss={notices.dismissCard}
            onResumeProgram={resumeProgram}
          />
        </div>
      )}
    </div>
  );

  const conversationPanel = (shown: ConversationHistory) => (
    <ConversationImageLoaderContext.Provider value={conversation.loadImage}>
    <ConversationPanel
      conversation={shown}
      loadingEarlier={conversation.loadingEarlier}
      onLoadEarlier={conversation.loadEarlier}
      programStatus={session.programStatus}
      screen={conversationScreen}
      offline={offline.cover !== null}
      mobile={mobile}
      // スマホは、ターミナルの入力欄と同じ設定に従う。PC は、チャットの設定に従う。
      enterSends={mobile ? composerEnterSends : conversationEnterSends}
      autoLoadEarlier={conversationAutoLoadEarlier}
      background={conversationBackgroundOf({ imageURL: conversationImage, tint: conversationTint ?? defaultConversationTint, color: conversationBackgroundColor })}
      look={conversationLook}
      terminalFontStack={terminalFontStack(fontChoice)}
      notice={chatCoversTerminal ? terminalNotice : ""}
      composerField={typingPlace.chatField}
      focusComposerField={typingPlace.focusChatField}
      topInset={noticesOverChat.height}
      actions={conversation.actions}
    />
    </ConversationImageLoaderContext.Provider>
  );

  // 列に描くのは、選んでいるペインのターミナルだけである。ほかのペインと、後ろに隠したセッションは描かない。
  const sessionDetails = detailsColumn === null || detailsColumn.slot === null || !active || !inPane ? null : createPortal(
    <SessionDetails
      content={{
        changedFiles: conversation.conversation === null ? null : changedFilesOf(conversation.conversation.entries),
        earlierUnread: conversation.conversation?.earlier ?? false,
        onPreviewFile: pathPreview.previewAlias === undefined ? undefined : (path) => pathPreview.previewLinkedPath.current?.(path),
        forwards: session.kind === "ssh" ? session.forwards ?? [] : null,
        onManageForwards: () => setPortForwardsOpen(true),
        directory: currentDirectory === "" ? session.presentation?.directory ?? "" : homeRelativeDirectory(currentDirectory, session.presentation?.homeDirectory),
        onBrowseDirectory: browseDirectory,
        destination,
        vpnProfile,
      }}
    />,
    detailsColumn.slot,
  );

  return (
    // 中の重なり（覆う知らせ、チャット、帯）は、ターミナルの上でだけ順を決める（isolate）。スマホで開く引き出しの
    // ナビゲーション（z-40）より手前に、覆う知らせ（z-40）が出ないためである。
    <section ref={region} aria-label={t("terminal.screenLabel", { title: displayTitle })} className="relative isolate flex min-h-0 flex-1 flex-col" onFocus={typingPlace.rememberFocused}>
      {/* 読み上げの領域は常に置き、中身を入れ替えて読ませる。カードと一緒に作ると、読み上げられないことがある。 */}
      <span aria-live="polite" className="sr-only">{cardAnnouncement}</span>
      {sessionDetails}
      <TerminalHeader session={session} link={link} mobile={mobile} vpnProfile={vpnProfile} onOpenNavigation={onOpenNavigation} onOpenOverview={onOpenSessionOverview}
        headerDrag={headerDrag} programBackground={headerProgramBackground}>
        {mobile || chatCoversTerminal ? null : (
          <IconButton label={t("terminal.search")} size="toolbar" tone="faint" className="focus:bg-hover"
            onClick={search.toggle}>
            <Icon name="search" className="size-4" />
          </IconButton>
        )}
        {mobile && notices.severity !== null ? (
          <TerminalNoticesButton severity={notices.severity} expanded={notices.mobileOpen} onToggle={notices.toggleMobile} buttonRef={notices.buttonRef} />
        ) : null}
        {conversation.conversation === null ? null : <ConversationViewButton view={conversation.view} splitFits={splitFits} mobile={mobile} onChange={conversation.setView} />}
        {detailsColumn === null || splitPane !== undefined ? null : <SessionDetailsButton column={detailsColumn} />}
        <IconButton
          ref={overflowTrigger}
          label={t("terminal.moreActions")}
          size={mobile ? "bar" : "toolbar"}
          tone="faint"
          aria-expanded={overflowOpen}
          className="focus:bg-hover"
          onClick={() => setOverflowOpen((current) => !current)}
        >
          <Icon name="moreHorizontal" className={mobile ? "size-5" : "size-4"} />
        </IconButton>
        {splitPane === undefined ? null : (
          <PaneToolbar title={displayTitle} focusMode={splitPane.focusMode} onFocusMode={splitPane.onFocusMode} onRemove={splitPane.onRemove} />
        )}
        {overflowOpen ? (
          <TerminalOverflowMenu
            {...(mobile && !chatCoversTerminal ? {
              onSearch: search.toggle,
            } : {})}
            onSplit={onSplit}
            splitPane={splitPane}
            onRemoveFromSplit={onRemoveFromSplit}
            splitRefusal={splitRefusal}
            triggerRef={overflowTrigger}
            osc52Enabled={osc52Enabled}
            onQuickCommands={openQuickCommands}
            onPortForwarding={session.kind === "ssh" ? () => setPortForwardsOpen(true) : undefined}
            onOpenRemoteDirectory={browseDirectory}
            sessionDetails={splitPane === undefined ? undefined : detailsColumn ?? undefined}
            onCopyContext={() => assembled.current?.copy.copyContext()}
            onCopyWithColors={() => assembled.current?.copy.copyWithColors()}
            onSaveScrollback={() => assembled.current?.copy.saveScrollback()}
            onReload={() => setReloads((count) => count + 1)}
            onToggleOsc52={async () => {
              const next = !osc52Enabled;
              try {
                await onOsc52Change?.(next);
                setOsc52Enabled(next);
                setTerminalNotice(t(next ? "terminal.osc52Enabled" : "terminal.osc52Disabled"));
              } catch {
                setTerminalNotice(t("terminal.settingsSaveFailed"));
              }
            }}
            onClose={() => setOverflowOpen(false)}
          />
        ) : null}
        <TerminalProgressBar progress={headerProgress({
          reported: programProgress,
          // 一覧の行と同じく、つながっていて問題の無いあいだの知らせだけを使う。
          working: sessionShowsDestination(session) && session.programStatus?.state === "working",
          chatShown: conversation.conversation !== null && conversation.view !== "terminal",
        })} />
      </TerminalHeader>
      {mobile ? null : statusBanners}

      <div className="relative flex min-h-0 flex-1 flex-col">
      {/* スマホのチャットは、ターミナルとキーバーと入力欄の上に重ねる。下のものは外さず、大きさを保つ。
          ターミナルの行数が変わると、Claude Code が切り替えのたびに描き直すためである。 */}
      <div className="flex min-h-0 flex-1 flex-col" inert={phoneConversation}>
      <div className="flex min-h-0 flex-1">
      <div ref={sessionOverviewOrigin} style={{ ...chosenBackgroundColor, ...lookStyle(look) }} className={`relative min-h-0 min-w-0 flex-1 overflow-clip bg-term-bg ${mobile ? "mx-2 rounded-card border border-line" : ""}`}>
        {!mobile && conversation.conversation !== null && conversation.view === "conversation" ? (
          // ターミナルの上に重ねる。ターミナルは大きさを保ち、プログラムは描き直さない。
          <div className="absolute inset-0 z-30">{conversationPanel(conversation.conversation)}</div>
        ) : null}
        {/* チャットの後ろに隠れたターミナルと、その上に出すものには、キーを届かせない。ターミナルの箱は包まずに inert に
            する。keyboardSlide.ts が、箱の親を区画として大きさを測るためである。 */}
        <div
          ref={host}
          inert={chatCoversTerminal}
          data-terminal-host=""
          {...(offline.cover === null ? {} : { "data-offline": "" })}
          {...keyboardOwnerProps}
          {...(shownPalette["data-term-palette"] === undefined ? {} : { "data-term-palette": shownPalette["data-term-palette"] })}
          {...(chosenFont(fontChoice) ? { "data-term-font": fontChoice.family === "" ? fontChoice.name : "named" } : {})}
          {...(hasBackground ? { "data-term-background": background ?? "" } : {})}
          {...(programBackground === null ? {} : { "data-program-background": "" })}
          // 分割したとき、入力先ではないペインを、設定の不透明度で薄く出す。
          {...(splitPane !== undefined && onScreen && !active && display.inactivePaneOpacity < 100 ? { "data-inactive-pane": "" } : {})}
          style={{
            ...(display.inactivePaneOpacity < 100 ? { "--inactive-pane-opacity": String(display.inactivePaneOpacity / 100) } as CSSProperties : {}),
            // 自作の配色の色。背景色を自分で決めていれば、そちらを先に使う。
            ...shownPalette.style,
            ...chosenBackgroundColor,
            ...(programBackground === null ? {} : { "--program-background": programBackground } as CSSProperties),
            ...(hasBackground
              ? {
                  "--ui-term-image": `url("${backgroundURL}")`,
                  "--ui-term-tint": String(tint ?? defaultTint),
                } as CSSProperties
              : {}),
            // 画面は、ステータス行に1行を譲る。大きさの監視が合わせ直す。
            ...(statusLineHeight === null ? {} : { bottom: `${statusLineHeight}px` }),
          }}
          // 画面に置いた2本の指は、ページではなく、ターミナルの文字をつまむ（attachFontZoom）。
          className="sshc-terminal-dimmable absolute inset-0 bg-term-bg [touch-action:pan-x_pan-y]"
        />
        <div className="contents" inert={chatCoversTerminal}>
        <div
          ref={statusLineHost}
          data-terminal-status-line=""
          hidden={statusLineHeight === null}
          style={statusLineHeight === null ? undefined : { height: `calc(${statusLineHeight}px + ${statusLinePadding})` }}
          className="absolute inset-x-0 bottom-0 overflow-hidden"
        />
        {stickyCommand && topCommand !== null && !search.open ? (
          <TerminalCommandHeader block={topCommand} onGoTo={() => terminal.current?.scrollToLine(topCommand.start.line)} />
        ) : null}
        {search.open ? <TerminalSearchBar search={search} mobile={mobile} bottomInset={searchBarBottom} /> : null}
        </div>
        {phoneConversation ? null : noticesOverScreen}
        {/* チャットをターミナルの上に重ねているあいだは、チャットの入力欄と重ならない上の端に出す。 */}
        {phoneConversation ? null : offlinePill(chatCoversTerminal ? "top" : "bottom")}
        <FontSizeTip tip={fontSizeTip} size={shownFontSize} settingsSize={resolvedFontSize} onReset={() => zoom(null)}
          onMakeDefault={() => setFontSizeToMakeDefault(shownFontSize)} />
        <TerminalNoticeToast notice={chatCoversTerminal ? "" : terminalNotice} />
      </div>
      {conversation.conversation !== null && conversation.view === "split" ? (
        <aside aria-label={t("conversation.log")} className="w-[42%] min-w-80 max-w-[640px] border-l border-line">{conversationPanel(conversation.conversation)}</aside>
      ) : null}
      </div>
      {portForwardsOpen ? (
        <TerminalPortForwards
          session={session}
          api={forwardApi}
          isRunTargetSession={runTarget !== undefined}
          {...(onForwardsChanged === undefined ? {} : { onChanged: onForwardsChanged })}
          onClose={() => setPortForwardsOpen(false)}
        />
      ) : null}
      {commandMarks && pointedCommand !== null ? (
        <TerminalCommandCard
          block={pointedCommand.block}
          home={session.presentation?.homeDirectory}
          mark={pointedCommand.mark}
          onCopy={() => assembled.current?.copy.copyCommandOutput(pointedCommand.block)}
          onSave={() => assembled.current?.copy.saveCommandOutput(pointedCommand.block)}
          onClose={commandCard.close}
          onPointerEnter={commandCard.keep}
          onPointerLeave={commandCard.leave}
        />
      ) : null}
      {linkSelection === null ? null : (
        <TerminalLinkPopover
          selection={linkSelection}
          opening={localhostLinks.openingOf(linkSelection.link.target)}
          onOpen={(choice) => localhostLinks.open(linkSelection.link.target, choice)}
          onClose={() => setLinkSelection(null)}
        />
      )}
      {inPane && onScreen ? <LocalhostForwardNotice notice={localhostLinks.notice} onStop={localhostLinks.stop} onDismiss={localhostLinks.dismiss} /> : null}
      {pathPreview.previewAlias === undefined || pathPreview.shown === null ? null : (
        <FilePreviewDialog
          alias={pathPreview.previewAlias}
          path={pathPreview.shown.path}
          paths={pathPreview.shown.paths}
          actions={pathPreview.fileActions}
          onClose={pathPreview.close}
        />
      )}
      {fontSizeToMakeDefault === null ? null : (
        <FontSizeDefaultDialog
          size={fontSizeToMakeDefault}
          onSaved={() => {
            setFontSizeToMakeDefault(null);
            // 保存できてから一時的な大きさを解き、ティップに設定の大きさを出し直す。保存するあいだは、設定の店が
            // 新しい大きさを先に出すので、もう設定の大きさで描いている。失敗して店が元の設定に戻すと、一時的な
            // 大きさがまた効く。
            zoom(null);
          }}
          onCancel={() => setFontSizeToMakeDefault(null)}
        />
      )}
      {pendingPaste === null || pendingPaste.sessionId !== session.id ? null : (
        <TerminalPasteDialog
          target={subtitle}
          text={pendingPaste.raw}
          onCancel={() => setPendingPaste(null)}
          onPaste={(raw) => {
            setPendingPaste(null);
            assembled.current?.paste(raw);
            if (pendingPaste.fromComposer === true) {
              assembled.current?.send("\r");
              composer.setText("");
            }
          }}
        />
      )}
      <KeyBar
        modifiers={modifiers}
        onTap={holdModifier}
        layout={keyBarLayout}
        directInput={directInput}
        onKey={(key) => assembled.current?.sendKey(key)}
        onDirectInput={switchDirectInput}
        onShowKeyboard={keyboardFromButtonOnly ? showKeyboard : undefined}
      />
      {directInput ? null : <TerminalComposer
        value={composer.text}
        secret={composer.secret}
        sendable={composer.sendable}
        placeholder={composer.placeholder}
        enterSends={composerEnterSends}
        fieldRef={composer.fieldRef}
        onChange={composer.setText}
        onPasteImages={pasteImages}
        onSecretChange={composer.setSecret}
        onSubmit={composer.submit}
      />}
      </div>
      {phoneConversation && conversation.conversation !== null ? (
        <div className="absolute inset-0 z-30">
          {conversationPanel(conversation.conversation)}
          {noticesOverScreen}
          {offlinePill("top")}
        </div>
      ) : null}
      {/* スマホのチャットの後ろに隠れず、inert にもならないように、重なりの外に置く。 */}
      {quickCommandsOpen ? (
        <TerminalQuickCommands
          // 開いたままパレットで別のスニペットを選んだら、そのスニペットで開き直す。
          key={quickCommandSnippet}
          session={session}
          initialSnippetId={quickCommandSnippet}
          initialCommand={quickCommandSelection}
          returnFocusRef={overflowTrigger}
          api={terminalCommandApiFor(runTarget)}
          onClose={() => setQuickCommandsOpen(false)}
          onCopied={() => setTerminalNotice(t("copy.done"))}
          onOpenSnippet={onOpenSnippet}
        />
      ) : null}
      </div>
    </section>
  );
}
