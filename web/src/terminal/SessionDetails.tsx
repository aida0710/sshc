import type { ReactNode } from "react";
import type { TerminalForward } from "../api/terminalSessions";
import { ChangedLinesLabel } from "../conversation/ChangedLinesLabel";
import { useTranslate } from "../i18n/context";
import { Icon, type IconName } from "../ui/icons";
import { PathText } from "../ui/PathText";
import { VPNRoute } from "../vpn/VPNRoute";
import type { ChangedFile } from "./changedFiles";
import { forwardAddress } from "./forwardAddress";
import { describeForwardProblem } from "./forwardProblem";
import type { SessionDestination } from "./sessionDestination";

const line = "flex min-h-7 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left";
const pressable = `${line} sshc-focus-inset transition-colors hover:bg-hover`;
const lineIcon = "size-3.5 shrink-0 text-ink-faint";

export type SessionDetailsContent = {
  // changedFiles は、Claude Code の会話が出ていないセッションでは null。
  changedFiles: readonly ChangedFile[] | null;
  // earlierUnread は、会話に、まだ読んでいない前の部分があるか。そこで書き換えたファイルは changedFiles に入らない。
  earlierUnread: boolean;
  // onPreviewFile は、ファイルのプレビューを開く。ファイルを読めないセッションでは undefined。
  onPreviewFile: ((path: string) => void) | undefined;
  // forwards は、ポート転送を使えないセッション（ローカルシェル）では null。
  forwards: readonly TerminalForward[] | null;
  onManageForwards: () => void;
  // directory は、作業フォルダ（ホームの下は ~ で始める）。分からなければ空。
  directory: string;
  // onBrowseDirectory は、作業フォルダを SFTP で開く。開けなければ undefined。
  onBrowseDirectory: (() => void) | undefined;
  destination: SessionDestination;
  // vpnProfile は、この接続が通る VPN プロファイルの名前。空なら通らない。
  vpnProfile: string;
};

// SessionDetails は、選んでいるセッションの、変更したファイル・ポート転送・作業フォルダ・接続先を並べる。
export function SessionDetails({ content }: { content: SessionDetailsContent }) {
  const t = useTranslate();
  const { changedFiles, forwards, directory, destination, vpnProfile } = content;
  return (
    <div className="flex flex-col gap-5">
      {changedFiles === null ? null : <ChangedFiles files={changedFiles} earlierUnread={content.earlierUnread} onPreview={content.onPreviewFile} />}
      {forwards === null ? null : (
        <Part title={t("terminal.portForwarding")} count={forwards.length}>
          {forwards.map((forward) => (
            <Fact key={forward.id || `${forward.kind}-${forward.listen}-${forward.to}`} icon="arrowLeftRight" problem={forward.problem === "" ? "" : describeForwardProblem(t, forward.problem)}>{forwardAddress(forward, t)}</Fact>
          ))}
          <button type="button" onClick={content.onManageForwards} className={`${pressable} text-xs text-ink-muted`}>
            <Icon name="settings" className={lineIcon} />{t("sessionDetails.manageForwards")}
          </button>
        </Part>
      )}
      {directory === "" ? null : (
        <Part title={t("sessionDetails.directory")}>
          {content.onBrowseDirectory === undefined ? <Fact icon="folder">{directory}</Fact> : (
            <button type="button" title={t("terminal.openDirectoryInSFTP")} onClick={content.onBrowseDirectory} className={pressable}>
              <Icon name="folder" className={lineIcon} />
              <PathText path={directory} className="font-mono text-xs text-ink-muted" />
            </button>
          )}
        </Part>
      )}
      <Part title={t("sessionDetails.connection")}>
        <p className={line}>
          <Icon name="terminal" className={lineIcon} />
          <VPNRoute name={vpnProfile} leadsToAddress className="max-w-[50%]" />
          <span title={destination.text} className={`min-w-0 truncate text-xs text-ink-muted ${destination.font}`}>{destination.text}</span>
        </p>
      </Part>
    </div>
  );
}

function ChangedFiles({ files, earlierUnread, onPreview }: { files: readonly ChangedFile[]; earlierUnread: boolean; onPreview: ((path: string) => void) | undefined }) {
  const t = useTranslate();
  return (
    <Part title={t("sessionDetails.changedFiles")} count={files.length}>
      {files.length === 0 ? <p className="px-2 py-1 text-xs text-ink-faint">{t("sessionDetails.noChangedFiles")}</p> : null}
      {files.map(({ path, lines }) => {
        const described = (
          <>
            <PathText path={path} className="grow font-mono text-xs text-ink" />
            {lines === undefined ? null : <ChangedLinesLabel lines={lines} />}
          </>
        );
        return onPreview === undefined
          ? <p key={path} title={path} className={line}>{described}</p>
          : <button key={path} type="button" title={path} onClick={() => onPreview(path)} className={pressable}>{described}</button>;
      })}
      {earlierUnread ? <p className="px-2 pt-1 text-xs text-ink-faint">{t("sessionDetails.earlierUnread")}</p> : null}
    </Part>
  );
}

function Part({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <section>
      <h3 className="flex items-center gap-1.5 px-2 pb-1 text-xs text-ink-faint">
        {title}
        {count === undefined || count === 0 ? null : <span className="tabular-nums">{count}</span>}
      </h3>
      {children}
    </section>
  );
}

// Fact は、押せない1行である。problem は、うまくいっていない理由で、あれば注意の色で添える。
function Fact({ icon, problem = "", children }: { icon: IconName; problem?: string; children: string }) {
  return (
    <div className="px-2 py-1">
      <p className="flex min-w-0 items-center gap-2">
        <Icon name={icon} className={lineIcon} />
        <span title={children} className="min-w-0 truncate font-mono text-xs text-ink-muted">{children}</span>
      </p>
      {problem === "" ? null : <p className="pl-[22px] text-xs text-notice-ink">{problem}</p>}
    </div>
  );
}
