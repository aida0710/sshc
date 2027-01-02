import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { HostEntry, HostIdentity } from "../api/config";
import { runTargetName } from "../api/runTargetNames";
import { useTranslate } from "../i18n/context";
import { runTargetRefusalCause, runTargetRefusalState } from "../terminal/runTargetProblem";
import type { RunTargetLink } from "../terminal/useRunTargetLink";
import type { RunTargetsState } from "../terminal/useRunTargets";
import { Icon } from "../ui/icons";
import { WorkingMark } from "../ui/WorkingMark";
import { useDismissibleLayer } from "../ui/useDismissibleLayer";
import { EngineInfoDialog } from "./EngineInfoDialog";
import { RunTargetProblemNotice } from "../terminal/RunTargetProblemNotice";
import { RemoteVaultUnlockDialog } from "./RemoteVaultUnlockDialog";
import { HostPickerDialog } from "./HostPickerDialog";
import { chooseRunTarget, runTargetChoices } from "./runTargetChoice";
import { recentConnectionsApi } from "../api/recentConnections";
import { ActionMenu, revealOnHoverAtPcSize, type ActionMenuItem } from "../ui/ActionMenu";
import { arrowKeyFocusIndex } from "../ui/arrowKeyFocus";

// リモートセッションに足す sshc エンジンは、このマシンの接続先から選ぶ。最近使ったものも、このマシンのものを出す。
const loadThisMachineRecent = () => recentConnectionsApi.recentConnections();

// choiceAttribute は、一覧を矢印キーで移る項目（エンジンを選ぶボタンと［追加］）に付ける。行の［…］は Tab で移る。
const choiceAttribute = "data-run-target-choice";

function choices(panel: HTMLElement): HTMLElement[] {
  return [...panel.querySelectorAll<HTMLElement>(`[${choiceAttribute}]`)].filter((choice) => !choice.hasAttribute("disabled"));
}

// RunTargetSwitcher はサイドバーの一番下にあり、画面が使う sshc エンジンを選ぶ。このマシンか、このマシンの
// エンジンが取り次ぐ SSH の接続先のエンジンである。選ぶと、画面はまるごとそのエンジンのものになる（設定・Snippets・
// 同期・更新も）。どの画面でも見えているので、選んだものへの接続の経過もここに出す。
export function RunTargetSwitcher({
  targets,
  link,
  aliases,
  hosts,
  onShowTerminal,
  onOpenConnectionSettings,
}: {
  targets: RunTargetsState;
  link: RunTargetLink;
  aliases: string[];
  hosts: HostEntry[];
  // onShowTerminal shows the terminal area, where the connection to the chosen engine and a refusal of it are
  // shown, with what fixes it.
  onShowTerminal: () => void;
  // onOpenConnectionSettings は、その sshc エンジンの接続先（このマシンの Connections）の設定を開く。色はそこで変える。
  onOpenConnectionSettings: (identity: HostIdentity) => void;
}) {
  const t = useTranslate();
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  // menuFor は、［…］のメニューを開いているエンジン。右クリックでも開くので、ここで持つ。
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  // 開いた一覧では、選んでいるエンジン（無ければ先頭）にフォーカスを置く。キーボードで開いたまま矢印で選べるようにする。
  useEffect(() => {
    const panel = panelRef.current;
    if (!open || panel === null) return;
    (panel.querySelector<HTMLElement>(`[${choiceAttribute}][aria-current="true"]`) ?? choices(panel)[0])?.focus();
  }, [open]);
  function moveAmongChoices(event: KeyboardEvent<HTMLDivElement>) {
    const available = choices(event.currentTarget);
    const current = available.indexOf(event.target as HTMLElement);
    if (current < 0) return;
    const next = arrowKeyFocusIndex(event.key, current, available.length);
    if (next === null) return;
    event.preventDefault();
    available[next]?.focus();
  }
  useDismissibleLayer({
    open,
    containerRefs: [rootRef],
    // 行の［…］のメニューは、この一覧の上に重なる層として開く。新しい層は下の層を閉じさせる（superseded）が、
    // 自分の行のメニューのときは一覧を開いたままにして、メニューを閉じたら一覧に戻る。
    onDismiss: (reason) => {
      if (reason === "superseded" && menuFor !== null) return;
      setOpen(false);
    },
    returnFocusRef: triggerRef,
  });

  const nameOf = (runTarget: string | null) => runTargetName(runTarget) ?? t("runTarget.thisMachine");
  // 一覧を読むまでは、選んでいるリモートセッションの接続名が分からない。
  const nameUnknown = targets.selected !== null && !targets.listed;
  const current = nameUnknown ? t("runTarget.stateLoading") : nameOf(targets.selected);
  const chosenState = linkStateWords();
  const choose = (runTarget: string | null) => {
    setOpen(false);
    chooseRunTarget({ targets, link, showTerminal: onShowTerminal }, runTarget);
  };
  // linkStateWords says what is happening to the chosen one; null when nothing needs saying.
  function linkStateWords(): string | null {
    switch (link.phase) {
      case "ready": return null;
      case "loading": return t("runTarget.stateLoading");
      case "connecting":
      case "awaitingEngine": return t("runTarget.stateConnecting");
      case "refused": return runTargetRefusalState(t, link.refusal);
    }
  }
  // engineActions は、一覧の行の［…］のメニューの項目。メニューは上に重なる層なので、選んでもこの一覧は閉じず、
  // 別の画面やダイアログへ移る項目だけが一覧を閉じる。
  function engineActions(runTarget: string, connection: HostEntry | undefined): ActionMenuItem[] {
    return [
      { label: t("engineInfo.open"), onSelect: () => { setOpen(false); targets.engineInfo.ask(runTarget); } },
      ...(connection === undefined ? [] : [{
        // リモートセッションを選んでいる間、Connections はリモートの接続先を出すので、localhost に戻って開く。
        label: t(targets.selected === null ? "runTarget.openConnectionSettings" : "runTarget.openConnectionSettingsLeaving"),
        onSelect: () => { setOpen(false); onOpenConnectionSettings(connection.identity); },
      }]),
      { label: t("runTarget.remove"), tone: "danger", onSelect: () => void targets.remove(runTarget) },
    ];
  }

  const row = (runTarget: string | null) => {
    const name = nameOf(runTarget);
    const chosen = targets.selected === runTarget;
    const connected = runTarget !== null && link.connectedEngines.has(runTarget);
    const settledNote = runTarget === null ? t("runTarget.thisMachineNote") : connected ? t("runTarget.stateConnected") : t("runTarget.stateNotConnected");
    const note = (chosen ? chosenState : null) ?? settledNote;
    // The note already says it could not connect; this adds why, when that is known.
    const refusalReason = chosen && link.refusal !== null ? runTargetRefusalCause(t, link.refusal, name) : "";
    // connection は、このマシンの SSH の設定にあるその接続先。消したものには、設定を開く項目を出さない。
    const connection = runTarget === null ? undefined : hosts.find((host) => host.identity.alias === name);
    return (
      <li key={runTarget ?? ""}
        // 右クリックか長押しでも［…］のメニューを開く。PC の大きさの画面では［…］が乗せたときだけ出るため。
        onContextMenu={runTarget === null ? undefined : (event) => {
          if (menuFor === runTarget) return;
          event.preventDefault();
          setMenuFor(runTarget);
        }}
        className={`group/row relative flex flex-wrap items-center gap-1 rounded-md ${chosen ? "bg-select-fill" : "hover:bg-hover"}`}>
        <button
          type="button"
          {...{ [choiceAttribute]: "" }}
          aria-current={chosen ? "true" : undefined}
          onClick={() => choose(runTarget)}
          className="flex min-h-10 min-w-0 grow basis-0 items-center gap-2 px-2 py-1 text-left md:min-h-7"
        >
          <LinkMark mark={chosen ? chosenMark(link) : runTarget === null || connected ? "live" : "idle"} />
          {/* サイドバーのセッションの行と同じく、接続名に1行目の幅を全部使わせ、状態の字は2行目に出す。
              状態の字を名前の横に並べると、長い接続名がその字に押されて切れ、どの接続先か見分けにくい。 */}
          <span className="min-w-0 grow">
            <span className="flex min-w-0 items-center gap-1.5">
              <span title={name} className={`min-w-0 truncate font-name text-sm ${chosen ? "font-semibold" : ""} text-ink`}>{name}</span>
              {targets.unread.has(runTarget) ? <UnreadMark label={t("runTarget.unread")} /> : null}
            </span>
            <span className={`block truncate text-2xs leading-[14px] ${chosen && link.phase === "refused" ? "text-danger" : "text-ink-faint"}`}>{note}</span>
          </span>
        </button>
        {/* サイドバーのセッションの行と同じく、PC の大きさの画面では乗せた行（とキーボードで触れた行）にだけ［…］を出し、
            接続名の行の右端に重ねる。スマホの組み方では行の中に常に出す。 */}
        {runTarget === null ? null : (
          <div className={`flex shrink-0 items-center desktop-layout:absolute desktop-layout:right-1 desktop-layout:top-1 desktop-layout:rounded-md ${
            chosen ? "desktop-layout:bg-select-fill" : "desktop-layout:bg-hover"
          } ${menuFor === runTarget ? "" : revealOnHoverAtPcSize}`}>
            <ActionMenu
              label={t("runTarget.actions", { alias: name })}
              items={engineActions(runTarget, connection)}
              triggerSize="row"
              triggerTouchDense
              triggerClassName="focus:bg-select-fill"
              iconClassName="size-3.5"
              open={menuFor === runTarget}
              onOpenChange={(next) => setMenuFor(next ? runTarget : null)}
            />
          </div>
        )}
        {refusalReason === "" ? null : (
          <p className="basis-full break-words px-2 pb-1 text-2xs leading-4 text-danger">{refusalReason}</p>
        )}
      </li>
    );
  };

  return (
    <div ref={rootRef} className="relative pt-2">
      {open ? (
        <div ref={panelRef} onKeyDown={moveAmongChoices} className="absolute bottom-full left-1 right-1 z-20 mb-1 rounded-lg border border-line bg-card p-1.5 shadow-float">
          <p className="px-2 pb-1 pt-0.5 text-2xs font-semibold text-ink-faint">{t("runTarget.heading")}</p>
          <ul aria-label={t("runTarget.heading")} className="flex flex-col gap-0.5">
            {runTargetChoices(targets.engines).map((runTarget) => row(runTarget))}
          </ul>
          <div className="my-1 border-t border-line" />
          {/* busy-label-exempt: メニューの行の形のボタン。Button の busyLabel と同じく、足している間は「接続中…」に替える。 */}
          <button
            type="button"
            {...{ [choiceAttribute]: "" }}
            disabled={targets.adding !== null}
            aria-busy={targets.adding !== null || undefined}
            onClick={() => setPicking(true)}
            className="flex min-h-10 w-full items-center gap-2 rounded-md px-2 text-left text-sm text-ink-muted hover:bg-hover md:min-h-7"
          >
            {targets.adding !== null ? <WorkingMark /> : <Icon name="plus" className="size-3.5" aria-hidden="true" />}
            {t(targets.adding !== null ? "busy.connecting" : "runTarget.add")}
          </button>
        </div>
      ) : null}
      {/* 接続先を選ぶと一覧は閉じるので、接続先が答えるまでの待ちは一覧の外に出す。［再試行］では、失敗の知らせを出した
          まま、押したボタンが待ちを示す。 */}
      {targets.adding === null || targets.problem !== null ? null : (
        <div role="status" className="mb-2 flex h-7 items-center gap-2 px-2.5 text-xs">
          <WorkingMark className="size-2.5 text-ink-muted" />
          <span title={targets.adding} className="min-w-0 truncate font-name font-semibold text-ink">{targets.adding}</span>
          <span className="shrink-0 text-2xs text-ink-muted">{t("runTarget.stateConnecting")}</span>
        </div>
      )}
      {targets.problem === null ? null : (
        <div className="mb-2">
          <RunTargetProblemNotice problem={targets.problem} onRetry={targets.retryProblem} onDismiss={targets.dismissProblem} />
        </div>
      )}
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-label={chosenState === null ? t("runTarget.choose", { name: current }) : t("runTarget.chooseWhile", { name: current, state: chosenState })}
        // 一覧は開くたびに［…］のメニューを閉じた形で出す。前に開いたまま一覧ごと閉じたメニューを、また開かない。
        onClick={() => { setMenuFor(null); setOpen((value) => !value); }}
        className={`flex h-10 w-full items-center gap-2 rounded-lg bg-well px-2.5 ${open ? "ring-1 ring-accent" : ""}`}
      >
        <LinkMark mark={chosenMark(link)} />
        <span className="flex min-w-0 grow flex-col text-left">
          <span className={`truncate text-2xs leading-[15px] ${link.phase === "refused" ? "text-danger" : "text-ink-muted"}`}>{chosenState ?? t("runTarget.label")}</span>
          <span title={current} className="truncate font-name text-xs font-semibold leading-4 text-ink">{current}</span>
        </span>
        {targets.unread.size > 0 ? <UnreadMark label={t("runTarget.unreadElsewhere")} /> : null}
        <Icon name="chevronRight" className={`size-3.5 shrink-0 text-ink-faint transition-transform ${open ? "-rotate-90" : "rotate-90"}`} />
      </button>
      <HostPickerDialog
        open={picking}
        heading={t("runTarget.addHeading")}
        aliases={aliases}
        hosts={hosts}
        loadRecent={loadThisMachineRecent}
        returnFocusRef={triggerRef}
        onChoose={(alias) => {
          setPicking(false);
          // 新しい追加を始めたら、前の失敗の知らせは用が済んでいる。
          targets.dismissProblem();
          // 足したエンジンは選んだものになるので、一覧から選んだときと同じくターミナルの領域を見せる。
          void targets.add(alias, () => {
            setOpen(false);
            onShowTerminal();
          });
        }}
        onClose={() => setPicking(false)}
      />
      {targets.engineInfo.openFor === null ? null : (
        <EngineInfoDialog key={targets.engineInfo.openFor} runTarget={targets.engineInfo.openFor} targets={targets} returnFocusRef={triggerRef} onClose={targets.engineInfo.close} />
      )}
      {/* After the information dialog so that, asked from there, it opens above it. */}
      {targets.vaultUnlock.unlockFor === null ? null : (
        <RemoteVaultUnlockDialog
          runTarget={targets.vaultUnlock.unlockFor}
          api={targets.api}
          onUnlocked={targets.vaultUnlock.unlocked}
          onClose={targets.vaultUnlock.close}
        />
      )}
    </div>
  );
}

type LinkMarkKind = "live" | "idle" | "waiting" | "failed";

function chosenMark(link: RunTargetLink): LinkMarkKind {
  switch (link.phase) {
    case "ready": return "live";
    case "refused": return "failed";
    case "loading":
    case "connecting":
    case "awaitingEngine": return "waiting";
  }
}

// LinkMark shows the state of a connection beside its name, which says it in words too.
function LinkMark({ mark }: { mark: LinkMarkKind }) {
  if (mark === "waiting") return <WorkingMark className="size-2.5 text-ink-muted" />;
  const fill = { live: "bg-live", idle: "bg-ink-faint", failed: "bg-danger" }[mark];
  return <span aria-hidden="true" data-link-mark={mark} className={`size-1.5 shrink-0 rounded-full ${fill}`} />;
}

// UnreadMark is the dot for a run target whose terminals sent a notification nobody has seen yet.
function UnreadMark({ label }: { label: string }) {
  return (
    <span className="flex shrink-0 items-center">
      <span aria-hidden="true" className="size-2 rounded-full bg-accent" />
      <span className="sr-only">{label}</span>
    </span>
  );
}
