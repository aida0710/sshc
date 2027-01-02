import { runTargetName } from "../api/runTargetNames";
import { forgetTabValue, readTabValue, writeTabValue } from "../ui/browserStorage";
import { sessionStorageKeys } from "../ui/browserStorageKeys";

// 入力欄（チャットと、スマホのターミナルの下の欄）に打って、まだ送っていない文を、セッションごとに残す。ほかの
// セッションを見て戻ったときと、ページを読み込み直したときに、続きから打てるようにするためである。
//
// 打った文にはシークレットが入ることがあるので、このタブの sessionStorage だけに置き、送ったとき、セッションを閉じたとき、
// サインアウトしたとき、Vault をロックしたときに消す。パスワードの問いへの答えは、ここには渡さない。

// composerDraftsLimit は、残す文の長さの合計（字）の上限である。ブラウザが1つのオリジンに許す sessionStorage
// （5MB ほど）を、ほかの値の分まで使い切らず、1字打つたびに書いても待たせない大きさにした。長い貼り付けでも収まる。
export const composerDraftsLimit = 200_000;

// ComposerDraftOwner は、書きかけの文がどのマシンのどのセッションのものかである。セッションの ID はエンジンごとに
// 付くので、マシンと組にする。
export type ComposerDraftOwner = {
  // runTarget は、セッションが動いているリモートセッションである。このマシンなら null。
  runTarget: string | null;
  sessionId: string;
};

// ComposerDraft は、残した文である。再読み込みしたあとも引けるよう、runTarget には今の接続名を書く（runTargetNames.ts）。
type ComposerDraft = ComposerDraftOwner & { text: string };

const keptName = (runTarget: string | null) => runTarget === null ? null : runTargetName(runTarget);

function isComposerDraft(value: unknown): value is ComposerDraft {
  if (typeof value !== "object" || value === null) return false;
  const { runTarget, sessionId, text } = value as Partial<Record<keyof ComposerDraft, unknown>>;
  return (runTarget === null || typeof runTarget === "string") && typeof sessionId === "string" && typeof text === "string";
}

// readDrafts は、残した文を、書いた順（最後に書いたものが後ろ）に返す。
function readDrafts(): ComposerDraft[] {
  const stored = readTabValue(sessionStorageKeys.composerDrafts);
  if (stored === null) return [];
  try {
    const drafts: unknown = JSON.parse(stored);
    return Array.isArray(drafts) ? drafts.filter(isComposerDraft) : [];
  } catch {
    return [];
  }
}

function writeDrafts(drafts: readonly ComposerDraft[]): void {
  if (drafts.length === 0) forgetTabValue(sessionStorageKeys.composerDrafts);
  else writeTabValue(sessionStorageKeys.composerDrafts, JSON.stringify(drafts));
}

function belongsTo(draft: ComposerDraft, { runTarget, sessionId }: ComposerDraftOwner): boolean {
  return draft.runTarget === keptName(runTarget) && draft.sessionId === sessionId;
}

// withinLimit は、長さの合計が上限に収まるまで、書いてから時間のたったものを除く。
function withinLimit(drafts: readonly ComposerDraft[]): ComposerDraft[] {
  let length = drafts.reduce((total, draft) => total + draft.text.length, 0);
  return drafts.filter((draft) => {
    if (length <= composerDraftsLimit) return true;
    length -= draft.text.length;
    return false;
  });
}

export function composerDraftOf(owner: ComposerDraftOwner): string {
  return readDrafts().find((draft) => belongsTo(draft, owner))?.text ?? "";
}

export function hasComposerDrafts(): boolean {
  return readDrafts().length > 0;
}

// keepComposerDraft は、owner の入力欄の文を text に替える。空なら消す。1つで上限を超える文は残さない。ほかの文を
// すべて消しても収まらないためである。
export function keepComposerDraft(owner: ComposerDraftOwner, text: string): void {
  const others = readDrafts().filter((draft) => !belongsTo(draft, owner));
  const keeps = text !== "" && text.length <= composerDraftsLimit;
  writeDrafts(keeps ? withinLimit([...others, { runTarget: keptName(owner.runTarget), sessionId: owner.sessionId, text }]) : others);
}

// forgetComposerDraftsOfClosedSessions は、runTarget のマシンのセッションのうち、もう開いていないものの文を消す。
export function forgetComposerDraftsOfClosedSessions({ runTarget, openSessionIds }: { runTarget: string | null; openSessionIds: readonly string[] }): void {
  const drafts = readDrafts();
  const kept = drafts.filter((draft) => draft.runTarget !== keptName(runTarget) || openSessionIds.includes(draft.sessionId));
  if (kept.length !== drafts.length) writeDrafts(kept);
}

// keepRenamedComposerDrafts は、前の接続名 from で残した文を、今の接続名 to のものにする。
export function keepRenamedComposerDrafts(from: string, to: string): void {
  const drafts = readDrafts();
  if (drafts.some((draft) => draft.runTarget === from)) writeDrafts(drafts.map((draft) => draft.runTarget === from ? { ...draft, runTarget: to } : draft));
}

export function forgetAllComposerDrafts(): void {
  forgetTabValue(sessionStorageKeys.composerDrafts);
}
