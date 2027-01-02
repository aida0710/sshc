import { useCallback, useEffect, useState } from "react";
import { remoteEnginesApi, type RemoteEngineList, type RemoteEnginesApi } from "../api/remoteEngines";
import { runTargetName, runTargetOfName } from "../api/runTargetNames";
import type { Translate } from "../i18n/context";
import { finishReadingChosenScreenPresets, keepChosenScreenPresets } from "../settings/remoteSessionScreenPresets";
import { chooseTabRunTarget, forgetRemovedRunTarget, useTabRunTarget } from "../settings/tabRunTarget";
import { failureCode } from "../api/client";
import { runTargetFailure, type RunTargetFailure } from "./runTargetProblem";
import { useRemoteVaultUnlock, type RemoteVaultUnlockState } from "./useRemoteVaultUnlock";
import { useOtherRunTargetSessions, type OtherRunTargetSessions, type RunTargetSessions } from "./useOtherRunTargetSessions";

// 接続先を指す文字は、add と adding と、足せなかったときの problem だけが接続名で、ほかはこのページの run target である
// （runTargetNames.ts）。
export type RunTargetsState = {
  // engines are the SSH hosts whose engine was added as a run target.
  engines: string[];
  // listed は、一覧を一度読み終えた（または読めなかった）か。リモートセッションごとに選んだ画面のプリセットも
  // 一覧にあるので、アプリの枠は、接続先が使うプリセットで先に描かずにこれを待つ。
  listed: boolean;
  // selected は、画面が使う sshc エンジン（Snippets・設定・同期・更新のほかの画面）。null はこのマシン。
  selected: string | null;
  // problem は、足す・外すが失敗したこと。次の操作が済むまで残るので、dismissProblem で消せる。
  problem: RunTargetProblem | null;
  dismissProblem: () => void;
  // retryProblem は、失敗した操作を同じ接続先でやり直す。やり直している間も problem は残る。
  retryProblem: () => Promise<void>;
  // adding は、追加している途中の接続先。null なら追加していない。接続先が応答しないと、SSH の接続の上限時間まで続く。
  adding: string | null;
  // select は、画面が使う sshc エンジンを替えて、whenSelected を行う（同じものを選んだときも行う）。保存していない
  // 下書きがあれば、替えずに false を返す。画面が破棄してよいかを確かめ、破棄すると決めたら、そのとき替えて
  // whenSelected を行う。選んだあとに続けることは、戻り値を見て行わず、whenSelected に渡す。
  select: (alias: string | null, whenSelected?: () => void) => boolean;
  // add は、リモートセッションに足して、select と同じように選ぶ。足せたら true を返す。
  add: (alias: string, whenSelected?: () => void) => Promise<boolean>;
  // remove は、一覧から外す。選んでいるものを外すときに保存していない下書きがあれば、外さずに終わる。画面が破棄してよいかを
  // 確かめ、破棄すると決めたら、そのとき外す。
  remove: (alias: string) => Promise<void>;
  // readAgain は、一覧を読み直す。接続名が変わったことを、次の定期の読み取りを待たずに知るのに使う。
  readAgain: () => void;
  // api and localVersion are what the engine information dialog asks with.
  api: RemoteEnginesApi;
  localVersion: string;
  vaultUnlock: RemoteVaultUnlockState;
  // unread は、選んでいない sshc エンジン（null はこのマシン）のうち、このブラウザが前に読んだあとにターミナルが
  // 通知を受けたもの（useOtherRunTargetSessions）。
  unread: OtherRunTargetSessions["unread"];
  // others は、選んでいない sshc エンジン（接続しているリモートセッションと、リモートセッションを選んでいるあいだの
  // このマシン）のセッションである。状態ごとの並びと、畳んだサイドバーの点が読む。
  others: readonly RunTargetSessions[];
  // engineInfo is the engine information dialog, from which an engine whose
  // version differs from this machine's is updated.
  engineInfo: EngineInfoDialogState;
};

// RunTargetProblem は、どの接続先へのどの操作が失敗したか。［再試行］で同じ操作をやり直すのに使う。
export type RunTargetProblem = RunTargetFailure & {
  alias: string;
  action: "add" | "remove";
};

export type EngineInfoDialogState = {
  // openFor is the run target the dialog is open for.
  openFor: string | null;
  ask: (alias: string) => void;
  close: () => void;
};

// useRunTargets は、リモートセッションに選べる sshc エンジンを持つ。このマシンと、このマシンのエンジンが
// 画面の操作を取り次ぐ SSH の接続先のエンジンである。選んだものはタブごとに持つ（settings/tabRunTarget.ts）。
export function useRunTargets({
  translate,
  enabled,
  localVersion,
  mayChange = () => true,
  api = remoteEnginesApi,
  otherSessionsShown = false,
}: {
  translate: Translate;
  enabled: boolean;
  localVersion: string;
  // mayChange は、画面が使うエンジンを今替えてよいかを返す。画面はエンジンごとに作り直すので、保存していない下書きを
  // 持つ画面があれば false を返し、画面が破棄してよいかを確かめる。破棄すると決めたら afterDiscard を行う。
  mayChange?: (afterDiscard: () => void) => boolean;
  api?: RemoteEnginesApi;
  // otherSessionsShown は、状態ごとの並びが、選んでいないエンジンのセッションを出しているか。出しているあいだは
  // 短い間隔で読む。
  otherSessionsShown?: boolean;
}): RunTargetsState {
  const [engines, setEngines] = useState<string[]>([]);
  const [loaded, setLoaded] = useState(false);
  const chosen = useTabRunTarget();
  // 前の失敗の知らせは、操作を始めたときには消さず、済んだか失敗したときに替える。［再試行］の間に知らせが
  // 消えて出直すと、押したボタンの待ちの印が見えず、フォーカスも外れ、開いた［直し方］も閉じるため。
  const [problem, setProblem] = useState<RunTargetProblem | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const vaultUnlock = useRemoteVaultUnlock();
  const [engineInfoFor, setEngineInfoFor] = useState<string | null>(null);
  const closeEngineInfo = useCallback(() => setEngineInfoFor(null), []);

  // adopt は、読んだ一覧を持つ。一覧には、リモートセッションごとに選んだ画面のプリセットと、選んだ表示もある。
  const adopt = useCallback((listed: RemoteEngineList) => {
    setEngines(listed.engines.map((engine) => engine.alias));
    keepChosenScreenPresets(listed);
  }, []);

  // adoptKeeping は、読み直した一覧を持つ。shown（このタブが出しているもの）は、ほかのタブが外していても残す。消すと、
  // 打っている途中のターミナルが localhost のものに替わる。
  const adoptKeeping = useCallback((listed: RemoteEngineList, shown: string | null) => {
    adopt(listed);
    if (shown !== null && engines.includes(shown)) setEngines((current) => current.includes(shown) ? current : [...current, shown]);
  }, [adopt, engines]);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void api.list()
      .then((listed) => { if (active) adopt(listed); })
      .catch(() => undefined)
      .finally(() => {
        if (!active) return;
        finishReadingChosenScreenPresets();
        setLoaded(true);
      });
    return () => { active = false; };
  }, [adopt, api, enabled]);

  const readAgain = useCallback(() => {
    void api.list().then((listed) => adoptKeeping(listed, chosen)).catch(() => undefined);
  }, [adoptKeeping, api, chosen]);

  // A remembered engine that is no longer a run target falls back to this
  // machine once the list is known.
  const selected = chosen !== null && (!loaded || engines.includes(chosen)) ? chosen : null;
  const { unread, others } = useOtherRunTargetSessions({ api, selected, enabled: enabled && engines.length > 0, listShown: otherSessionsShown });

  const select = useCallback((alias: string | null, whenSelected?: () => void) => {
    // 下書きが2つ以上の所（SFTP のタブなど）にあれば、1つ破棄したあとも次の下書きで止まるので、もう一度尋ねる。
    const selectUnlessDrafted = (): boolean => {
      if (alias !== selected && !mayChange(selectUnlessDrafted)) return false;
      setProblem(null);
      chooseTabRunTarget(alias);
      whenSelected?.();
      return true;
    };
    return selectUnlessDrafted();
  }, [mayChange, selected]);

  // report shows why a request about an engine failed. A different version is
  // answered with the information dialog, whose Update fixes it.
  const report = useCallback((error: unknown, alias: string, action: RunTargetProblem["action"]) => {
    if (failureCode(error) === "remote_engine_incompatible") {
      setProblem(null);
      setEngineInfoFor(action === "add" ? runTargetOfName(alias) : alias);
      return;
    }
    const name = action === "add" ? alias : runTargetName(alias);
    setProblem({ ...runTargetFailure(translate, error, name), alias, action });
  }, [translate]);

  const add = useCallback(async (name: string, whenSelected?: () => void) => {
    setAdding(name);
    try {
      await api.add(name);
      // 足したものの run target は、一覧を読んで決める。前にこの接続名だった接続先をこのページが出していると、その
      // run target が接続名と同じ字なので、字だけでは取り違える。
      const listed = await api.list().catch(() => null);
      if (listed !== null) adoptKeeping(listed, chosen);
      const runTarget = runTargetOfName(name);
      setEngines((current) => current.includes(runTarget) ? current : [...current, runTarget]);
      setProblem(null);
      select(runTarget, whenSelected);
      return true;
    } catch (error) {
      report(error, name, "add");
      return false;
    } finally {
      setAdding(null);
    }
  }, [adoptKeeping, api, chosen, report, select]);

  const remove = useCallback(async (alias: string) => {
    // 画面が使っているものを外すと、画面は localhost のものに作り直される。select と同じく、保存していない下書きが
    // あるときは、外す前に尋ねる。
    const removeUnlessDrafted = async (): Promise<void> => {
      if (alias === selected && !mayChange(() => void removeUnlessDrafted())) return;
      try {
        adoptKeeping(await api.remove(alias), chosen === alias ? null : chosen);
        setProblem(null);
        // もう外れているので、ここでは尋ねない。答えを待つあいだに下書きができて断られると、外したものがこのタブの選択に
        // 残る。
        if (chosen === alias) chooseTabRunTarget(null);
        forgetRemovedRunTarget(alias);
      } catch (error) {
        report(error, alias, "remove");
      }
    };
    await removeUnlessDrafted();
  }, [adoptKeeping, api, chosen, mayChange, report, selected]);

  const dismissProblem = useCallback(() => setProblem(null), []);
  const retryProblem = useCallback(async () => {
    if (problem === null) return;
    const { alias, action } = problem;
    if (action === "add") await add(alias);
    else await remove(alias);
  }, [add, problem, remove]);
  return { engines, listed: loaded, selected, problem, dismissProblem, retryProblem, adding, select, add, remove, readAgain, api, localVersion, vaultUnlock, unread, others,
    engineInfo: { openFor: engineInfoFor, ask: setEngineInfoFor, close: closeEngineInfo },
  };
}
