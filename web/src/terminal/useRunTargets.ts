import { useCallback, useEffect, useState } from "react";
import { remoteEnginesApi, type RemoteEngineList, type RemoteEnginesApi } from "../api/remoteEngines";
import { runTargetName } from "../api/runTargetNames";
import type { Translate } from "../i18n/context";
import { finishReadingChosenScreenPresets, keepChosenScreenPresets } from "../settings/remoteSessionScreenPresets";
import { chooseTabRunTarget, currentTabRunTarget, forgetRemovedRunTarget, useTabRunTarget } from "../settings/tabRunTarget";
import { failureCode } from "../api/client";
import { runTargetFailure, type RunTargetFailure } from "./runTargetProblem";
import { useRemoteVaultUnlock, type RemoteVaultUnlockState } from "./useRemoteVaultUnlock";
import { useOtherRunTargetSessions, type OtherRunTargetSessions, type RunTargetSessions } from "./useOtherRunTargetSessions";

// リモートセッションは ID で指す（runTargetNames.ts）。まだ足していない接続先の add、adding と、足せなかったときの
// problem だけが、接続名で指す。
export type RunTargetsState = {
  // engines は、リモートセッションに足した sshc エンジンの ID（RemoteEngine.id）。足した順に並ぶ。
  engines: string[];
  // listed は、一覧を一度読み終えた（または読めなかった）か。リモートセッションごとに選んだ画面のプリセットも
  // 一覧にあるので、アプリの枠は、接続先が使うプリセットで先に描かずにこれを待つ。
  listed: boolean;
  // selected は、画面が使う sshc エンジン（Snippets・設定・同期・更新のほかの画面）の ID。null はこのマシン。
  selected: string | null;
  // problem は、足す・外すが失敗したこと。次の操作が済むまで残るので、dismissProblem で消せる。
  problem: RunTargetProblem | null;
  dismissProblem: () => void;
  // retryProblem は、失敗した操作を同じ接続先でやり直す。やり直している間も problem は残る。
  retryProblem: () => Promise<void>;
  // adding は、追加している途中の接続先の接続名。null なら追加していない。接続先が応答しないと、SSH の接続の上限時間まで続く。
  adding: string | null;
  // select は、画面が使う sshc エンジンを替えて、whenSelected を行う（同じものを選んだときも行う）。保存していない
  // 下書きがあれば、替えずに false を返す。画面が破棄してよいかを確かめ、破棄すると決めたら、そのとき替えて
  // whenSelected を行う。選んだあとに続けることは、戻り値を見て行わず、whenSelected に渡す。
  select: (runTarget: string | null, whenSelected?: () => void) => boolean;
  // add は、接続名 alias の接続先をリモートセッションに足して、select と同じように選ぶ。足せたら true を返す。
  add: (alias: string, whenSelected?: () => void) => Promise<boolean>;
  // remove は、一覧から外す。選んでいるものを外すときに保存していない下書きがあれば、外さずに終わる。画面が破棄してよいかを
  // 確かめ、破棄すると決めたら、そのとき外す。
  remove: (runTarget: string) => Promise<void>;
  // readAgain は、一覧を読み直す。接続名が変わったことと、接続名を使われて外れたものを、次の定期の読み取りを待たずに
  // 知るのに使う。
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

// FailedOperation は、失敗した操作と、その相手。足すときは、まだ ID が無いので接続名で指す。
type FailedOperation = { action: "add" } | { action: "remove"; runTarget: string };

// RunTargetProblem は、どの接続先へのどの操作が失敗したか。［再試行］で同じ操作をやり直すのに使う。
export type RunTargetProblem = RunTargetFailure & FailedOperation & {
  // alias は、失敗の知らせに出す接続名。
  alias: string;
};

export type EngineInfoDialogState = {
  // openFor is the run target the dialog is open for.
  openFor: string | null;
  ask: (runTarget: string) => void;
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
    setEngines(listed.engines.map((engine) => engine.id));
    keepChosenScreenPresets(listed);
  }, []);

  // adoptKeepingShown は、読み直した一覧を持つ。このタブが出しているものは、このタブが外した（removed）のでなければ、一覧に
  // 無くても残す。消すと、打っている途中のターミナルが localhost のものに替わる。外れた ID への要求は、エンジンが断る。
  const adoptKeepingShown = useCallback((listed: RemoteEngineList, removed: string | null) => {
    keepChosenScreenPresets(listed);
    setEngines((current) => {
      const ids = listed.engines.map((engine) => engine.id);
      const shown = currentTabRunTarget();
      const keeps = shown !== null && shown !== removed && current.includes(shown) && !ids.includes(shown);
      return keeps ? [...ids, shown] : ids;
    });
  }, []);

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
    void api.list().then((listed) => adoptKeepingShown(listed, null)).catch(() => undefined);
  }, [adoptKeepingShown, api]);

  // A remembered engine that is no longer a run target falls back to this
  // machine once the list is known.
  const selected = chosen !== null && (!loaded || engines.includes(chosen)) ? chosen : null;
  const { unread, others } = useOtherRunTargetSessions({ api, selected, enabled: enabled && engines.length > 0, listShown: otherSessionsShown });

  const select = useCallback((runTarget: string | null, whenSelected?: () => void) => {
    // 下書きが2つ以上の所（SFTP のタブなど）にあれば、1つ破棄したあとも次の下書きで止まるので、もう一度尋ねる。
    const selectUnlessDrafted = (): boolean => {
      if (runTarget !== selected && !mayChange(selectUnlessDrafted)) return false;
      setProblem(null);
      chooseTabRunTarget(runTarget);
      whenSelected?.();
      return true;
    };
    return selectUnlessDrafted();
  }, [mayChange, selected]);

  // report は、操作が失敗した理由を、接続名 alias の接続先のものとして知らせる。互換でない sshc だと断られたときは、更新で
  // 直せるので、情報ダイアログを開く。足す操作にはまだ ID が無いので接続名で開くが、このマシンのエンジンは互換でない接続先も
  // 足すので（remoteengine.Manager.AddEngine）、足す操作がこの理由で断られることは無い。
  const report = useCallback((error: unknown, alias: string, operation: FailedOperation) => {
    if (failureCode(error) === "remote_engine_incompatible") {
      setProblem(null);
      setEngineInfoFor(operation.action === "remove" ? operation.runTarget : alias);
      return;
    }
    setProblem({ ...runTargetFailure(translate, error, alias), ...operation, alias });
  }, [translate]);

  const add = useCallback(async (alias: string, whenSelected?: () => void) => {
    setAdding(alias);
    try {
      const { id } = await api.add(alias);
      setEngines((current) => current.includes(id) ? current : [...current, id]);
      setProblem(null);
      select(id, whenSelected);
      return true;
    } catch (error) {
      report(error, alias, { action: "add" });
      return false;
    } finally {
      setAdding(null);
    }
  }, [api, report, select]);

  const remove = useCallback(async (runTarget: string) => {
    // 画面が使っているものを外すと、画面は localhost のものに作り直される。select と同じく、保存していない下書きが
    // あるときは、外す前に尋ねる。
    const removeUnlessDrafted = async (): Promise<void> => {
      if (runTarget === selected && !mayChange(() => void removeUnlessDrafted())) return;
      try {
        adoptKeepingShown(await api.remove(runTarget), runTarget);
        setProblem(null);
        // もう外れているので、ここでは尋ねない。答えを待つあいだに下書きができて断られると、外したものがこのタブの選択に
        // 残る。
        if (chosen === runTarget) chooseTabRunTarget(null);
        forgetRemovedRunTarget(runTarget);
      } catch (error) {
        report(error, runTargetName(runTarget), { action: "remove", runTarget });
      }
    };
    await removeUnlessDrafted();
  }, [adoptKeepingShown, api, chosen, mayChange, report, selected]);

  const dismissProblem = useCallback(() => setProblem(null), []);
  const retryProblem = useCallback(async () => {
    if (problem === null) return;
    if (problem.action === "add") await add(problem.alias);
    else await remove(problem.runTarget);
  }, [add, problem, remove]);
  return { engines, listed: loaded, selected, problem, dismissProblem, retryProblem, adding, select, add, remove, readAgain, api, localVersion, vaultUnlock, unread, others,
    engineInfo: { openFor: engineInfoFor, ask: setEngineInfoFor, close: closeEngineInfo },
  };
}
