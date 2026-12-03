import { updateScreenPreset } from "../settings/screenPreset";
import type { SettingsPreset } from "../settings/settingsStore";
import type { ConversationView } from "./conversationView";

// withConversationView は、プリセットのターミナルの設定に、Claude Code の表示を入れたものを返す。既定の
// ターミナルだけは書かず、選んでいないプリセットと同じ形にする。
export function withConversationView(preset: SettingsPreset, view: ConversationView): SettingsPreset {
  const { conversationView: _previous, ...terminal } = preset.terminal ?? {};
  return { ...preset, terminal: view === "terminal" ? terminal : { ...terminal, conversationView: view } };
}

// saveConversationView は、ターミナルの見出しのボタンで選んだ表示を、この画面が読むプリセットに残す。表示は
// ターミナルごとではなく、どのターミナルにも同じものを使うので、設定に置く。
export function saveConversationView(view: ConversationView): void {
  void updateScreenPreset((preset) => withConversationView(preset, view)).catch(() => undefined);
}
