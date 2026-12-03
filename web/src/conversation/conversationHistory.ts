import type { Conversation, ConversationEntry } from "./conversationBlocks";

// ConversationHistory は、画面が持っている会話である。エンジンは記録の終わりの部分だけを答えるので、画面は答えを
// つないで持つ。前の部分を読み足すと、始めの側へ伸びる。
export type ConversationHistory = {
  entries: ConversationEntry[];
  // earlier は、entries より前の発言が記録にあるかである。
  earlier: boolean;
  // cursor は、entries より前の部分を聞くときに渡す位置である。前があるのに undefined なのは、持ちきれずに
  // 始めの側を落としたときで、そこから先はもう読み足せない。
  cursor: string | undefined;
  // revision は、最後に受け取った記録の終わりの部分のものである。
  revision: string;
  queued: string[];
  // model、effort、permissionMode は、記録が最後に言った、Claude Code のモデルと effort とモードである。まだ
  // 分からなければ undefined。
  model: string | undefined;
  effort: string | undefined;
  permissionMode: string | undefined;
};

// maximumHeldEntries は、画面が持つ項目の数の上限である。長い作業では項目が増え続け、項目は結果の文字も
// 持つので、ブラウザのメモリを抑える。超えた分は始めの側から落とす。
const maximumHeldEntries = 1500;

// withNewestPart は、持っている会話 held に、記録の終わりの部分 newest をつなぐ。newest の最初の項目が held にあれば、
// そこから後ろを newest で置き換える（道具の呼び出しは、結果が届くと変わる）。無ければ、別の会話（/clear のあと）か、
// 間が空くほど進んだ会話なので、newest だけにする。
export function withNewestPart(held: ConversationHistory | null, newest: Conversation): ConversationHistory {
  const first = newest.entries[0];
  const overlap = held === null || first === undefined ? -1 : held.entries.findIndex((entry) => entry.id === first.id);
  // 記録の終わりの部分にモデルやモードの行が無いときは、前に読んだものを持ち続ける。
  const settings = { model: newest.model ?? held?.model, effort: newest.effort ?? held?.effort, permissionMode: newest.permissionMode ?? held?.permissionMode };
  if (held === null || overlap < 0) {
    return { entries: newest.entries, earlier: newest.earlier, cursor: newest.cursor, revision: newest.revision, queued: newest.queued, ...settings };
  }
  return bounded({ ...held, entries: [...held.entries.slice(0, overlap), ...newest.entries], revision: newest.revision, queued: newest.queued, ...settings });
}

// withEarlierPart は、持っている会話 held の前に、それより前の部分 earlier をつなぐ。
export function withEarlierPart(held: ConversationHistory, earlier: Conversation): ConversationHistory {
  const known = new Set(held.entries.map((entry) => entry.id));
  return bounded({ ...held, entries: [...earlier.entries.filter((entry) => !known.has(entry.id)), ...held.entries], earlier: earlier.earlier, cursor: earlier.cursor });
}

function bounded(history: ConversationHistory): ConversationHistory {
  if (history.entries.length <= maximumHeldEntries) return history;
  return { ...history, entries: history.entries.slice(-maximumHeldEntries), earlier: true, cursor: undefined };
}
