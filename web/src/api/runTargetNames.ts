import { useSyncExternalStore } from "react";

// 画面は、リモートセッションを、このページが最初に知った接続名（run target）で見分ける。接続名が変わっても、ページの中では
// それを使い続ける。ターミナル、下書き、分割、未読の印は run target ごとに持つので、替えると別のリモートセッションとして
// 作り直し、保存していない入力と表示を失うためである。
//
// 今の接続名（runTargetName）を使うのは、画面に出す字、sshc エンジンへの要求のパス（currentEnginePath）と、ページより
// 長く残すか、ほかのタブと比べるもの（保存する値、通知の tag）である。

// ListedEngine は、リモートセッションの一覧（/api/v1/engines）の1件のうち、名前についてのものである。formerAliases は
// 前の接続名で、古い順に並ぶ。
type ListedEngine = { alias: string; formerAliases?: readonly string[] };

// names は、run target から今の接続名を引く。一覧から消えたものも、この画面が出し続けることがあるので残す。
let names: ReadonlyMap<string, string> = new Map();
// unlisted は、保存してあった接続名から始めた run target で、まだ一覧と照らしていないものである。
let unlisted: ReadonlySet<string> = new Set();
// renames は、前の接続名から今の接続名を引く。前の接続名を、今は別の接続先が使っていれば載せない。
let renames: ReadonlyMap<string, string> = new Map();
// current は、画面が読む今の名前である。名前が変わったときだけ、別のものになる。
let current: RunTargetNames = { names, renames };
const listeners = new Set<() => void>();

export type RunTargetNames = Readonly<{ names: ReadonlyMap<string, string>; renames: ReadonlyMap<string, string> }>;

// runTargetName は、run target の今の接続名である。
export function runTargetName(runTarget: string): string {
  return names.get(runTarget) ?? runTarget;
}

// runTargetNames は、run target が使っていた接続名を、今のものを先頭にして返す。
export function runTargetNames(runTarget: string): string[] {
  const name = runTargetName(runTarget);
  return [name, ...[...renames].filter(([, to]) => to === name).map(([from]) => from)];
}

function runTargetNamed(name: string, except: ReadonlySet<string> = new Set()): string | undefined {
  return [...names].find(([runTarget, known]) => known === name && !except.has(runTarget))?.[0];
}

// runTargetOfName は、接続名 name（前の接続名でもよい）の run target である。
export function runTargetOfName(name: string): string {
  return runTargetNamed(name) ?? runTargetNamed(renames.get(name) ?? name) ?? name;
}

// runTargetOfKeptName は、保存してあった接続名から始めるときの run target である。一覧を読む前に使い始めるので、覚えて
// おき、一覧で前の接続名だと分かったら、その接続先のものにする。
export function runTargetOfKeptName(name: string): string {
  const known = runTargetNamed(name) ?? runTargetNamed(renames.get(name) ?? name);
  if (known !== undefined || name === "") return known ?? name;
  names = new Map(names).set(name, name);
  unlisted = new Set(unlisted).add(name);
  return name;
}

// newRunTarget は、初めて知った接続先の run target である。接続名のままにするが、その字を前からある run target が使って
// いれば、接続名に使えない # で番号を付けて分ける。
function newRunTarget(alias: string, used: ReadonlySet<string>): string {
  let runTarget = alias;
  for (let number = 2; names.has(runTarget) || used.has(runTarget); number += 1) runTarget = `${alias}#${number}`;
  return runTarget;
}

// renamedRunTarget は、engine が、この画面の知っている接続先の名前を変えたものなら、その run target である。
//
// 前の接続名を今は別の接続先が使っていれば、この画面の知っている名前がどちらを指すかを決める。engine の今の接続名も
// 知っているか、保存してあった名前で始めただけなら、別の接続先のほうである。
function renamedRunTarget(engine: ListedEngine, listed: ReadonlySet<string>, claimed: ReadonlySet<string>): string | undefined {
  for (const former of [...(engine.formerAliases ?? [])].reverse()) {
    const runTarget = runTargetNamed(former, claimed);
    if (runTarget === undefined) continue;
    const reused = listed.has(former);
    if (reused && (unlisted.has(runTarget) || runTargetNamed(engine.alias) !== undefined)) continue;
    return runTarget;
  }
  return undefined;
}

// runTargetsOf は、読んだ一覧の接続先の run target を、一覧の順に返す。接続名が変わっていれば、今の接続名を覚え直して、
// 画面に描き直させる。
export function runTargetsOf(engines: readonly ListedEngine[]): string[] {
  const listed = new Set(engines.map((engine) => engine.alias));
  const claimed = new Map<string, string>();
  const used = () => new Set(claimed.values());
  for (const engine of engines) {
    const runTarget = renamedRunTarget(engine, listed, used());
    if (runTarget !== undefined) claimed.set(engine.alias, runTarget);
  }
  for (const { alias } of engines) {
    if (!claimed.has(alias)) claimed.set(alias, runTargetNamed(alias, used()) ?? newRunTarget(alias, used()));
  }
  adopt(claimed, renamesOf(engines, listed));
  return engines.map(({ alias }) => claimed.get(alias) ?? alias);
}

function renamesOf(engines: readonly ListedEngine[], listed: ReadonlySet<string>): ReadonlyMap<string, string> {
  return new Map(engines.flatMap(({ alias, formerAliases = [] }) => formerAliases.filter((former) => !listed.has(former)).map((former) => [former, alias] as const)));
}

function adopt(claimed: ReadonlyMap<string, string>, nextRenames: ReadonlyMap<string, string>): void {
  const nextNames = new Map(names);
  let nameChanged = false;
  for (const [alias, runTarget] of claimed) {
    nameChanged ||= runTargetName(runTarget) !== alias;
    nextNames.set(runTarget, alias);
  }
  const renamesChanged = nextRenames.size !== renames.size || [...nextRenames].some(([from, to]) => renames.get(from) !== to);
  names = nextNames;
  unlisted = new Set([...unlisted].filter((runTarget) => ![...claimed.values()].includes(runTarget)));
  renames = nextRenames;
  if (!nameChanged && !renamesChanged) return;
  current = { names, renames };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// useRunTargetNames は、接続名が変わるたびに、呼んだ部品を描き直す。
export function useRunTargetNames(): RunTargetNames {
  return useSyncExternalStore(subscribe, () => current);
}

// enginePath は、リモートセッションへ取り次ぐ要求のパス（/api/v1/engines/<run target>/… と /engines/<run target>/…）の、
// run target の前と後ろである。
const enginePath = /^((?:\/api\/v1)?\/engines\/)([^/?]+)(.*)$/u;

// currentEnginePath は、run target で組み立てたパスを、今の接続名のパスにする。API は run target ごとに1度だけ作り、接続名が
// 変わったあとも使い続けるので、送る直前に替える。ほかのパスはそのまま返す。
export function currentEnginePath(path: string): string {
  const [, before, runTarget, after] = enginePath.exec(path) ?? [];
  if (before === undefined || runTarget === undefined || after === undefined) return path;
  return `${before}${encodeURIComponent(runTargetName(decodeURIComponent(runTarget)))}${after}`;
}

export function resetRunTargetNamesForTests(): void {
  names = new Map();
  unlisted = new Set();
  renames = new Map();
  current = { names, renames };
  for (const listener of listeners) listener();
}
