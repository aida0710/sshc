// 名前の付いた一覧（プリセット、配色、ワークスペース）で、同じ名前を2つ作らないための決まり。

// comparedName は、同じ名前かどうかを比べる形である。グループの名前と同じく大文字と小文字を区別せず、前後の空白は
// 見た目では分からないので除く。ワークスペースは、sshcエンジン（terminalworkspace の nameTaken）も同じ決まりで断る。
function comparedName(name: string): string {
  return name.trim().toLowerCase();
}

// namesOfOthers は、items のうち ownId のほかの項目の名前を返す。名前を変えるときに、自分の名前を重複に数えないためである。
// ownId は、新しい項目の名前を決めるときは undefined。
export function namesOfOthers(items: readonly { id: string; name?: string }[], ownId: string | undefined): string[] {
  return items.filter((item) => item.id !== ownId).map((item) => item.name ?? "");
}

// isNameTaken は、takenNames に name と同じ名前があるかを返す。空の名前は、まだ名前が無いことを表すので、重複に
// 数えない。
export function isNameTaken(name: string, takenNames: readonly string[]): boolean {
  const compared = comparedName(name);
  return compared !== "" && takenNames.some((taken) => comparedName(taken) === compared);
}

// firstUnusedName は、番号 first から順に nameWith が作る名前のうち、takenNames に無い最初のものを返す。
export function firstUnusedName(nameWith: (number: number) => string, { first, takenNames }: { first: number; takenNames: readonly string[] }): string {
  let number = first;
  while (isNameTaken(nameWith(number), takenNames)) number += 1;
  return nameWith(number);
}

// unusedNameFrom は、sshc が自動で付ける名前を返す。同じ名前が takenNames にあれば「Dracula 2」のように番号を付け、
// 番号が上限（maxCharacters 文字）で切れないよう、番号の前を縮める。
export function unusedNameFrom(name: string, { takenNames, maxCharacters }: { takenNames: readonly string[]; maxCharacters: number }): string {
  const characters = Array.from(name);
  const nameWith = (number: number) => {
    const suffix = number === 1 ? "" : ` ${number}`;
    return characters.slice(0, maxCharacters - suffix.length).join("") + suffix;
  };
  return firstUnusedName(nameWith, { first: 1, takenNames });
}
