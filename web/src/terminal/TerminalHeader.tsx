import type { CSSProperties, ReactNode } from "react";
import type { TerminalSession } from "../api/terminalSessions";
import { useTranslate } from "../i18n/context";
import { Icon } from "../ui/icons";
import { VPNRoute } from "../vpn/VPNRoute";
import { useSessionDestination } from "./sessionDestination";
import { exitedAbnormally, sessionStateText, sessionStatusTone, sessionWaitsForConnection } from "./sessionStatus";
import { WorkingMark } from "../ui/WorkingMark";
import type { StreamLink } from "./streamLink";
import { useNumberedDisplayTitle } from "./sessionNumbersContext";
import { SessionTitle } from "./SessionTitle";
import { desktopHeaderHeight } from "./terminalFrame";
import { terminalDisplayTitle, terminalSubtitle } from "./terminalPresentation";
import { IconButton } from "../ui/IconButton";
import { monospaceTextEms } from "../ui/monospaceTextWidth";
import { usePhoneTopBarHeight } from "../ui/phoneTopBarHeight";
import type { NameRoom } from "./useReloadButtonFits";
import type { HeaderDragHandlers } from "../splitView/paneControls";
import { readableInkOn } from "../theme/accentColor";

// detailSize は、見出しの名前の後ろに並べるVPNのルートと行き先の大きさである。残りの幅に全文が入らなければ「…」で縮むが、
// 112px（basis-28）より狭くはしない。112px（それより短いものは全文の幅）も残らなければ、次の行へ折り返して隠れる。
// 112px より狭いと、VPN のルートも行き先も数文字しか見えず、出しても役に立たない（行き先なら約15字が見える幅）。
// 並んだものは残りの幅を同じだけ分け合うので、VPN のルートが前に加わると、それまで広がっていた行き先は 112px まで縮む。
const detailSize = "min-w-0 grow basis-28 max-w-max";

// セッションの名前が接続名でないとき（ユーザーやターミナルが付けた名前、前面のプログラムの名前）は、どの接続先のものかは
// 行き先にしか出ない。長い名前に押し出されないよう、行き先の幅（全文か、長ければ 112px）を先に取り、名前を縮める。
// 先に取るのは、ヘッダーの行が 256px 以上のときだけにする。それより狭いと、名前に 112px を残せない。
const keptDestinationRoom = "@container/details text-xs @min-[16rem]/header:min-w-(--kept-destination-width)";
// 先に取った幅は見積もり（monospaceTextEms）なので、足りなくても折り返して隠れないよう、行き先は残った幅に合わせて縮める。
const keptDestinationSize = "@min-[16rem]/header:basis-[min(7rem,100%_-_9px)]";
// VPN のルートは、行き先と並べてどちらも 112px 以上になる幅（間の 9px を2つ含めて 242px）があるときだけ出す。
const vpnRouteBesideKeptDestination = "@max-[15.125rem]/details:hidden";

// keptDestinationWidth は、行き先 text のために先に取る幅である。名前との間の 9px と、端数で切れないための 1px を含む。
function keptDestinationWidth(text: string): string {
  return `calc(9px + min(7rem, ${monospaceTextEms(text)}em + 1px))`;
}

// detailRowHeight は、VPNのルートと行き先の行の高さである。低いと字の下が切れ、高いと折り返して隠したはずの次の行の上の端が見える。
const detailRowHeight = "h-[21px] before:h-[21px]";

// TerminalHeader は、ターミナルの上の見出しである。広い画面では40pxの行、スマホではアプリの見出しに代わる
// 上のバーになる（ナビゲーションを開くボタン、名前と行き先、右側の操作）。右側の操作は children で受け取る。
export function TerminalHeader({ session, link, mobile, vpnProfile, onOpenNavigation, onOpenOverview, headerDrag, programBackground, nameRoom, children }: {
  session: TerminalSession;
  link: StreamLink;
  mobile: boolean;
  // vpnProfile は、この接続が通るVPNルートの名前である。空なら通らない。
  vpnProfile: string;
  onOpenNavigation: (() => void) | undefined;
  // onOpenOverview は、開いているセッションの縮小画面を並べる全体表示を開く。スマホの縦の組み方でだけ渡し、
  // そのときは名前と行き先の部分がボタンになる。
  onOpenOverview: (() => void) | undefined;
  // headerDrag は、見出しの名前の部分をつかんで、セッションをほかのペインやサイドバーのワークスペースへ動かす操作である。
  // 右のボタンからは動かせない。
  headerDrag: HeaderDragHandlers | undefined;
  // programBackground は、PC のヘッダーの地にするプログラムの背景色（#rrggbb）である。字はその上で読める色にする
  // （index.css の .sshc-terminal-header）。null なら配色の地の色。
  programBackground: string | null;
  // nameRoom は、名前が全部見えているかと、残りの幅を測るための参照である。
  nameRoom?: NameRoom;
  children: ReactNode;
}) {
  const t = useTranslate();
  const topBar = usePhoneTopBarHeight<HTMLDivElement>({ measured: mobile });
  const destination = useSessionDestination(session);
  const displayTitle = terminalDisplayTitle(session);
  const numberedDisplayTitle = useNumberedDisplayTitle();
  const connectionStatus = sessionStateText(t, session, displayTitle);
  // 見出しが状態を言葉で出すのは、接続中のあいだだけである。接続済みは点が言い、再接続中・終了・ブラウザの
  // リンクが落ちているときは見出しの下の行が1度だけ言う。言葉は、どの場合もスクリーンリーダー向けに残す。
  const saysState = session.state === "connecting" && link.phase === "live";
  const keepsDestination = session.kind === "ssh" && displayTitle !== terminalSubtitle(session);
  // スマホには言葉を置く幅が無いが、読み上げには残す。
  const stateText = <span role="status" className={!saysState || mobile ? "sr-only" : `shrink-0 text-xs ${sessionStatusTone(session)}`}>{connectionStatus}</span>;
  return (
    // スマホの高さは下限にする。OS のフォントサイズを大きくすると名前と行き先の2行が54pxに収まらず、上下にはみ出して
    // リモートセッションのラベルとターミナルに隠れる。
    <div
      ref={topBar}
      className={`relative flex shrink-0 items-center ${mobile ? "min-h-[54px] gap-1.5 pl-0.5 pr-1.5" : `sshc-terminal-header ${desktopHeaderHeight} gap-[9px] pl-3.5 pr-2.5`}`}
      {...(programBackground === null ? {} : {
        "data-program-background": "",
        style: { "--program-background": programBackground, "--program-ink": readableInkOn(programBackground) } as CSSProperties,
      })}
    >
      {mobile && onOpenNavigation !== undefined ? (
        <IconButton label={t("shell.navigationToggle")} size="bar" onClick={onOpenNavigation}>
          {/* ほかの画面の見出しのメニューのボタンと同じアイコンにする。‹ は「戻る」と読まれた。 */}
          <Icon name="menu" className="size-5" />
        </IconButton>
      ) : null}
      <TitleArea title={numberedDisplayTitle(session)} headerDrag={headerDrag} onOpenOverview={mobile ? onOpenOverview : undefined}>
        <div className={`flex min-w-0 items-center ${mobile ? "" : "@container/header"}`}>
          {/* 接続を待っているあいだは、一覧の行と同じく、形の変わる印にする。 */}
          {sessionWaitsForConnection(session) ? <WorkingMark className="mr-[9px] size-2 text-notice-ink" /> : (
            <span
              aria-hidden="true"
              className={`mr-[9px] size-2 shrink-0 rounded-full ${
                session.state === "exited"
                  ? exitedAbnormally(session) ? "bg-danger" : "bg-ink-faint"
                  : link.phase !== "live" ? "bg-notice-ink" : "bg-live"
              }`}
            />
          )}
          {/* 接続名は最後に縮める。名前が接続名なら、行き先とバッジは、名前が幅を取った残りにだけ並べる。名前が接続名で
              ないときは、行き先（接続名）の幅を先に取る（keptDestinationRoom）。 */}
          <p className="min-w-0"><SessionTitle session={session} textRef={nameRoom?.name} textClassName={`font-semibold text-ink ${mobile ? "text-base" : "text-ui"}`} /></p>
          {mobile ? stateText : (
            // 行き先とバッジは1行に入る分だけ出し、入りきらないものは次の行へ折り返して、この行の高さの外で隠す。
            // 行の先頭のものは折り返せないので、幅の無い ::before を先頭に置き、行き先もバッジと同じく隠れるようにする。
            // 名前との間は ::before の後ろの間なので、名前が幅を使い切ったときは、この間も取らない。
            <div ref={nameRoom?.rest}
              style={keepsDestination ? { "--kept-destination-width": keptDestinationWidth(destination.text) } as CSSProperties : undefined}
              className={`flex min-w-0 flex-1 flex-wrap items-center gap-x-[9px] overflow-hidden before:content-[''] ${detailRowHeight} ${keepsDestination ? keptDestinationRoom : ""}`}>
              <VPNRoute name={vpnProfile} leadsToAddress className={`${detailSize} ${keepsDestination ? vpnRouteBesideKeptDestination : ""}`} />
              <span title={destination.text} className={`truncate text-xs text-ink-faint ${destination.font} ${detailSize} ${keepsDestination ? keptDestinationSize : ""}`}>{destination.text}</span>
              {stateText}
            </div>
          )}
        </div>
        {mobile ? (
          <p className="mt-px flex min-w-0 items-center gap-1 pl-[17px] text-xs text-ink-faint">
            {/* 行き先と接続の段階は1行に並ばないので、接続を待つあいだは段階だけを出す。 */}
            {saysState ? <span className={`truncate ${sessionStatusTone(session)}`}>{connectionStatus}</span> : (
              <>
                <VPNRoute name={vpnProfile} leadsToAddress className="max-w-[50%]" />
                <span title={destination.text} className={`truncate ${destination.font}`}>{destination.text}</span>
              </>
            )}
          </p>
        ) : null}
      </TitleArea>
      {children}
    </div>
  );
}

// TitleArea は、見出しの名前と行き先を入れる部分である。PC ではつかんでセッションを動かせる。全体表示を開けるときは、
// 部分いっぱいに透明なボタンを重ね、押すと開く。名前と行き先（段落と、接続の状態を読み上げる領域）はボタンの外に
// 置いたままにする。ボタンの中には文の段落も読み上げの領域も置けないためである。
function TitleArea({ title, headerDrag, onOpenOverview, children }: {
  title: string;
  headerDrag: HeaderDragHandlers | undefined;
  onOpenOverview: (() => void) | undefined;
  children: ReactNode;
}) {
  const t = useTranslate();
  return (
    <div className={`relative min-w-0 flex-1 ${headerDrag === undefined ? "" : "cursor-grab"}`}
      {...(headerDrag === undefined ? {} : { draggable: true, onDragStart: headerDrag.onDragStart, onDragEnd: headerDrag.onDragEnd })}>
      {children}
      {onOpenOverview === undefined ? null : (
        // 押したときの地が字のすぐ左と上下で切れないよう、部分より少し広げる。
        <button type="button" aria-haspopup="dialog" aria-label={t("terminal.sessionOverviewOpen", { title })} onClick={onOpenOverview}
          className="sshc-focus-inset absolute -inset-x-1 -inset-y-1 rounded-md" />
      )}
    </div>
  );
}
