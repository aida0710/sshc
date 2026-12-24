// ConversationView は、Claude Code が動いているターミナルを、どう出すかである。
// - terminal: ターミナルだけ
// - split: ターミナルの右にチャット
// - conversation: チャットだけ
export type ConversationView = "terminal" | "split" | "conversation";

// 既定のターミナルだけは、プリセットに書かない。
const defaultConversationView = "terminal" satisfies ConversationView;
type StoredConversationView = { conversationView?: Exclude<ConversationView, typeof defaultConversationView> };

export function conversationViewOf(settings: { conversationView?: StoredConversationView["conversationView"] | undefined }): ConversationView {
  return settings.conversationView ?? defaultConversationView;
}

export function storedConversationView(view: ConversationView): StoredConversationView {
  return view === defaultConversationView ? {} : { conversationView: view };
}

// minimumSplitWidthPx は、ターミナルとチャットを横に並べるのに要る、ターミナルの区画の幅である。チャットの幅は
// 320px より狭くならないので、これより狭い区画では、ターミナルに80桁ぶんの幅が残らない。
export const minimumSplitWidthPx = 900;

// shownConversationView は、選んだ view を、この画面で出せる形にする。2つを並べる幅が無い（スマホ、分割した
// 狭いペイン）ときは、横並びをターミナルだけにする。PC で横並びにした人がスマホで開いたときに見たいのは、
// 並べた左のターミナルである（ユーザーの判断、2026-12-03）。
export function shownConversationView(view: ConversationView, splitFits: boolean): ConversationView {
  return !splitFits && view === "split" ? "terminal" : view;
}

// defaultConversationTint は、チャットで背景の画像に重ねる地の濃さ（%）の既定である。ターミナルの既定（55）より
// 濃い。ターミナルの文字はマスごとに地を持てるが、チャットの文は画像のすぐ上に載るので、濃くしないと読めない。
export const defaultConversationTint = 80;

// claudeCodeProgram は、Claude Code が状態の報告（OSC 7501）で名乗る名前である。
export const claudeCodeProgram = "claude-code";
