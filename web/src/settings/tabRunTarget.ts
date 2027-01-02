import { useSyncExternalStore } from "react";
import { runTargetName, runTargetOfKeptName } from "../api/runTargetNames";
import { readTabValue, writeTabValue } from "../ui/browserStorage";
import { sessionStorageKeys } from "../ui/browserStorageKeys";
import { keepMachineState } from "./machineState";
import { currentThisMachineSettings, interfaceState, subscribeThisMachineSettings, thisMachineSettingsState } from "./settingsStore";

// このタブで選んでいる sshc エンジン（run target。null はこのマシン）。
//
// 選択はタブごとに持つ。このマシンのエンジンにも最後に選んだもの（interface の runTarget）を残すが、読むのは新しく
// 開いたタブの最初の1回だけである。開いているタブがそれに従うと、ほかのタブで選び直したときに、打っている途中の
// ターミナルが別のマシンのものに替わり、続きの文字がそのマシンへ届く。
//
// 再読み込みしても同じものを出すよう、sessionStorage に写しを置く。""（このマシンを選んでいる）と、写しが無いこと
// （まだ決めていない）は別のものである。
//
// 保存するのは今の接続名で、このページの run target ではない（runTargetNames.ts）。接続名が変わったら保存し直す。

// chosen は、このタブの選択（run target）。"" はこのマシン、undefined はまだ決めていない。
let chosen: string | undefined;
const listeners = new Set<() => void>();

// keptName は、選択 runTarget の、保存する名前である。
const keptName = (runTarget: string) => runTarget === "" ? "" : runTargetName(runTarget);

function keepInTab(runTarget: string): void {
  chosen = runTarget;
  writeTabValue(sessionStorageKeys.runTarget, keptName(runTarget));
}

// firstChoice は、開いたばかりのタブの選択を決める。再読み込みなら前の選択、新しいタブなら最後に選んだもの。
// このマシンの設定をまだ読んでいなければ決めない。
function firstChoice(): void {
  const kept = readTabValue(sessionStorageKeys.runTarget);
  if (kept !== null) {
    chosen = runTargetOfKeptName(kept);
    return;
  }
  const { document, loadFailed } = thisMachineSettingsState();
  if (document !== null) keepInTab(runTargetOfKeptName(interfaceState(document, "runTarget")));
  // 読めなかったタブは、このマシンの画面で始まる。あとで読めたときに、使っている画面を替えない。
  else if (loadFailed) keepInTab("");
}

// currentTabRunTarget は、このタブで選んでいる sshc エンジン（null はこのマシン）である。React の外で読む。
export function currentTabRunTarget(): string | null {
  if (chosen === undefined) firstChoice();
  return chosen === undefined || chosen === "" ? null : chosen;
}

// subscribe は、選び直したときと、開いたばかりのタブの選択を決める設定が届いたときに知らせる。
function subscribe(listener: () => void) {
  listeners.add(listener);
  const unsubscribeSettings = subscribeThisMachineSettings(listener);
  return () => {
    listeners.delete(listener);
    unsubscribeSettings();
  };
}

export function useTabRunTarget(): string | null {
  return useSyncExternalStore(subscribe, currentTabRunTarget);
}

// chooseTabRunTarget は、このタブで使う sshc エンジンを替え、次に新しく開くタブの最初の選択にもする。
export function chooseTabRunTarget(runTarget: string | null): void {
  keepInTab(runTarget ?? "");
  listeners.forEach((listener) => listener());
  keepMachineState("runTarget", keptName(runTarget ?? ""));
}

// forgetRemovedRunTarget は、外したリモートセッションを、新しく開くタブの最初の選択から外す。このタブの選択は
// 変えない。
export function forgetRemovedRunTarget(runTarget: string): void {
  if (interfaceState(currentThisMachineSettings(), "runTarget") === runTargetName(runTarget)) keepMachineState("runTarget", "");
}

// keepRenamedTabRunTarget は、接続名が変わったあと、このタブの選択を今の接続名で保存し直す。再読み込みしたときに、
// 同じリモートセッションから始めるためである。
export function keepRenamedTabRunTarget(): void {
  if (chosen !== undefined) keepInTab(chosen);
}

// keepRenamedLastRunTarget は、新しく開くタブの最初の選択が前の接続名 from なら、今の接続名 to にする。
export function keepRenamedLastRunTarget(from: string, to: string): void {
  if (interfaceState(currentThisMachineSettings(), "runTarget") === from) keepMachineState("runTarget", to);
}

// forgetTabRunTargetForTests は、テストで、再読み込みしたあとのタブにする。sessionStorage も空にすれば、新しく開いた
// タブになる。
export function forgetTabRunTargetForTests(): void {
  chosen = undefined;
}
