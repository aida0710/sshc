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
};

// maximumHeldEntries は、画面が持つ項目の数の上限である。長い作業では項目が増え続け、項目は結果の文字も
// 持つので、ブラウザのメモリを抑える。超えた分は始めの側から落とす。エンジンが1度に答えた終わりの部分は、これより多くても
// 全部持つ。
const maximumHeldEntries = 1500;

// withNewestPart は、持っている会話 held に、記録の終わりの部分 newest をつなぐ。newest の最初の項目が held にあれば、
// そこから後ろを newest で置き換える（道具の呼び出しは、結果が届くと変わる）。無ければ、別の会話（/clear のあと）か、
// 間が空くほど進んだ会話なので、newest だけにする。
export function withNewestPart(held: ConversationHistory | null, newest: Conversation): ConversationHistory {
  // 前の発言があるのに項目が1つも無い答えは、記録の終わりに、項目にならない長い行が続いているだけで、会話は替わって
  // いない。/clear のあとの新しい記録には、前の発言が無い。
  if (held !== null && held.entries.length > 0 && newest.entries.length === 0 && newest.earlier) {
    return { ...held, revision: newest.revision, queued: newest.queued };
  }
  const overlap = held === null ? -1 : overlapAt(held, newest);
  if (held === null || overlap < 0) {
    return { entries: newest.entries, earlier: newest.earlier, cursor: newest.cursor, revision: newest.revision, queued: newest.queued };
  }
  // newest だけで上限を超えることがある。newest の始めを落とすと、次の終わりの部分とつながらなくなり、受け取るたびに始めの
  // 側が足されたり落ちたりする。
  return bounded({ ...held, entries: [...held.entries.slice(0, overlap), ...newest.entries], revision: newest.revision, queued: newest.queued }, newest.entries.length);
}

// overlapAt は、終わりの部分 newest の最初の項目が、持っている会話 held の何番目にあるかを返す。無ければ -1。
function overlapAt(held: ConversationHistory, newest: Conversation): number {
  const first = newest.entries[0];
  return first === undefined ? -1 : held.entries.findIndex((entry) => entry.id === first.id);
}

// startsPastHeld は、終わりの部分 newest が、持っている会話 held より先から始まっていて、あいだの発言が抜けているかも
// しれないかを返す。画像を含む長い行の後ろに返事が届くと、エンジンは返事だけを答えるので、1つ進んだだけでも起きる。
export function startsPastHeld(held: ConversationHistory | null, newest: Conversation): boolean {
  return held !== null && held.entries.length > 0 && newest.entries.length > 0 && newest.earlier && overlapAt(held, newest) < 0;
}

// withPartBefore は、終わりの部分 newest の前に、それより前の部分 before をつないで、1つの終わりの部分にする。
export function withPartBefore(newest: Conversation, before: Conversation): Conversation {
  return { ...before, entries: [...before.entries, ...newest.entries], revision: newest.revision, queued: newest.queued };
}

// withEarlierPart は、持っている会話 held の前に、それより前の部分 earlier をつなぐ。
export function withEarlierPart(held: ConversationHistory, earlier: Conversation): ConversationHistory {
  const known = new Set(held.entries.map((entry) => entry.id));
  return bounded({ ...held, entries: [...earlier.entries.filter((entry) => !known.has(entry.id)), ...held.entries], earlier: earlier.earlier, cursor: earlier.cursor }, held.entries.length);
}

// bounded は、上限を超えた分を始めの側から落とす。終わりの側の keptEntries 件は、上限より多くても落とさない。
function bounded(history: ConversationHistory, keptEntries: number): ConversationHistory {
  const limit = Math.max(maximumHeldEntries, keptEntries);
  if (history.entries.length <= limit) return history;
  return { ...history, entries: history.entries.slice(-limit), earlier: true, cursor: undefined };
}
