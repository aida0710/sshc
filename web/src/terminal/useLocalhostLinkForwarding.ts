import { useCallback, useEffect, useRef, useState } from "react";
import type { TerminalSession, TerminalSessionsApi } from "../api/terminalSessions";
import { runTargetName } from "../api/runTargetNames";
import { useTranslate } from "../i18n/context";
import { useScreenInterface } from "../settings/presetInterface";
import { useToast } from "../ui/useToast";
import { describeForwardFailure } from "./forwardProblem";
import {
  forwardedLinkURL,
  linkOpeningFor,
  localhostLinkForwardingOf,
  localhostLinkOf,
  openedForward,
  reusableForward,
  type LinkOpenChoice,
  type LinkOpening,
} from "./localhostLinks";
import { reserveBrowserTab } from "./reservedBrowserTab";
import { openTerminalURL } from "./TerminalLinkPopover";

// LocalhostForwardNotice は、localhost のリンクを転送して開いたことの知らせである。転送を待つあいだ（forwarding）、
// 開いたあと（opened）、転送できなかったとき（failed）の3つの段がある。id は押した回ごとに替わり、段が変わっても
// 同じ回のあいだは替わらない。
export type LocalhostForwardNotice = {
  id: number;
  // machine は、リンクの localhost があるマシン（セッションの接続名）、destination はリンクのホストとポートである。
  machine: string;
  destination: string;
} & (
  | { phase: "forwarding" }
  | { phase: "opened"; url: string; listen: string; forwardId: string; reused: boolean; stopping: boolean }
  | { phase: "failed"; reason: string }
);

export type LocalhostLinkOpener = {
  openingOf: (target: string) => LinkOpening;
  open: (target: string, choice: LinkOpenChoice) => void;
  notice: LocalhostForwardNotice | null;
  stop: () => void;
  dismiss: () => void;
};

// useLocalhostLinkForwarding は、session のターミナルで押した localhost のリンクを、そのセッションにローカル転送を
// 足してから開く（localhostLinks.ts）。リモートセッションのローカルシェルの転送は、このマシンのエンジンが開く
// （internal/httpserver/remote_shell_forwards.go）。同じ転送先の転送が動いていれば、それを使う。ターミナルは組み立てたときの
// 関数を持ち続けるので、返す関数は描き直しても替わらず、今のセッションと設定を読む。
export function useLocalhostLinkForwarding({ session, runTarget, api, onForwardsChanged }: {
  session: TerminalSession;
  // runTarget は、セッションが動いているリモートセッションの ID である。このマシンで動いていれば undefined。
  runTarget: string | undefined;
  // api は、セッションの動いているエンジンの転送の API（forwardApi.ts の forwardApiFor）である。
  api: Pick<TerminalSessionsApi, "startTerminalForward" | "stopTerminalForward">;
  onForwardsChanged: (() => void | Promise<void>) | undefined;
}): LocalhostLinkOpener {
  const t = useTranslate();
  const showToast = useToast();
  const forwarding = localhostLinkForwardingOf(useScreenInterface());
  const [notice, setNotice] = useState<LocalhostForwardNotice | null>(null);
  const current = useRef({ session, runTarget, forwarding, api, notice, t, showToast, onForwardsChanged });
  useEffect(() => {
    current.current = { session, runTarget, forwarding, api, notice, t, showToast, onForwardsChanged };
  });
  // 待っている転送がある間に押したリンクは受け付けない。二度押しで転送を2つ作らない。
  const pending = useRef(false);
  const nextId = useRef(0);

  const openingOf = useCallback((target: string): LinkOpening => linkOpeningFor({
    target,
    sessionOnAnotherMachine: current.current.session.kind === "ssh" || current.current.runTarget !== undefined,
    forwarding: current.current.forwarding,
    pageHostname: window.location.hostname,
  }), []);

  const openForwarded = useCallback(async (target: string) => {
    const link = localhostLinkOf(target);
    if (link === null || pending.current) return;
    const { session: shown, runTarget: sessionEngine, api: forwardApi, t: translate } = current.current;
    const id = ++nextId.current;
    // localhost があるマシンは、SSH のセッションなら接続先、リモートセッションのローカルシェルならそのエンジンのマシンである。
    const about = { id, machine: shown.alias ?? (sessionEngine === undefined ? shown.title : runTargetName(sessionEngine)), destination: link.destination };
    // タブは押したこの場で開けておき、転送ができてから行き先を入れる（reservedBrowserTab.ts）。
    const tab = reserveBrowserTab();
    const forwards = shown.forwards ?? [];
    const reused = reusableForward(forwards, link);
    if (reused !== undefined) {
      const url = forwardedLinkURL(target, reused.listen);
      tab.open(url);
      setNotice({ ...about, phase: "opened", url, listen: reused.listen, forwardId: reused.id, reused: true, stopping: false });
      return;
    }
    pending.current = true;
    setNotice({ ...about, phase: "forwarding" });
    try {
      // 接続先が転送を許可していないか、そのポートを誰も待ち受けていなければ、開いたページは空になるだけなので、
      // 開く前に engine に転送先へつないでみてもらう。
      const listed = await forwardApi.startTerminalForward(shown.id, { kind: "local", listenPort: 0, destination: link.destination }, { checkDestination: true });
      const opened = openedForward({ listed, sessionId: shown.id, link, before: new Set(forwards.map((forward) => forward.id)) });
      if (opened === undefined) throw new Error("the started forward is not in the session list");
      const url = forwardedLinkURL(target, opened.listen);
      tab.open(url);
      setNotice({ ...about, phase: "opened", url, listen: opened.listen, forwardId: opened.id, reused: false, stopping: false });
      void current.current.onForwardsChanged?.();
    } catch (caught) {
      tab.cancel();
      setNotice({ ...about, phase: "failed", reason: describeForwardFailure(translate, caught) });
    } finally {
      pending.current = false;
    }
  }, []);

  const open = useCallback((target: string, choice: LinkOpenChoice) => {
    if (choice === "forwarded") void openForwarded(target);
    else openTerminalURL(target);
  }, [openForwarded]);

  const dismiss = useCallback(() => setNotice(null), []);

  const stop = useCallback(async () => {
    const { notice: shownNotice, session: shown, api: forwardApi, t: translate, showToast: toast } = current.current;
    if (shownNotice?.phase !== "opened" || shownNotice.stopping) return;
    // 転送の ID は、セッションが接続し直すと数え直すので、止める転送は今の一覧から待ち受けのアドレスで探す。
    const forwardId = (shown.forwards ?? []).find((forward) => forward.listen === shownNotice.listen && forward.to === shownNotice.destination)?.id
      ?? shownNotice.forwardId;
    setNotice({ ...shownNotice, stopping: true });
    try {
      await forwardApi.stopTerminalForward(shown.id, forwardId);
      setNotice((latest) => (latest?.id === shownNotice.id ? null : latest));
      toast(translate("terminal.forwardStopped"), { tone: "success" });
      void current.current.onForwardsChanged?.();
    } catch (caught) {
      setNotice((latest) => (latest?.id === shownNotice.id ? { ...shownNotice, stopping: false } : latest));
      toast(describeForwardFailure(translate, caught));
    }
  }, []);

  return { openingOf, open, notice, stop: () => void stop(), dismiss };
}
