// ConversationView は、Claude Code が動いているターミナルを、どう出すかである。
// - terminal: ターミナルだけ
// - split: ターミナルの右にチャット
// - conversation: チャットだけ
export type ConversationView = "terminal" | "split" | "conversation";

// shownConversationView は、選んだ view を、この画面で出せる形にする。スマホの幅に2つは並ばないので、
// 横並びはチャットだけにする。
export function shownConversationView(view: ConversationView, mobile: boolean): ConversationView {
  return mobile && view === "split" ? "conversation" : view;
}

// claudeCodeProgram は、Claude Code が状態の報告（OSC 7501）で名乗る名前である。
export const claudeCodeProgram = "claude-code";
