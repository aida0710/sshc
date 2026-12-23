import type { MessageKey } from "../i18n/messages";

// SlashCommand は、入力欄で / を打ったときに候補に出す Claude Code のコマンドである。
export type SlashCommand = {
  name: string;
  description: MessageKey;
  // opensMenu は、送ると Claude Code がターミナルにメニューを開くかである。メニューはチャットに描けないので、
  // 送ったあとターミナルを出す。
  opensMenu: boolean;
};

// slashCommands は、候補に出すコマンドである。Claude Code は使えるコマンドの一覧を外に出さないので、
// よく使う組み込みのものだけを持つ（2.1.334 で確認）。ここに無いコマンドも、打てば送れる。
const slashCommands: readonly SlashCommand[] = [
  { name: "/clear", description: "conversation.commandClear", opensMenu: false },
  { name: "/compact", description: "conversation.commandCompact", opensMenu: false },
  { name: "/model", description: "conversation.commandModel", opensMenu: true },
  { name: "/effort", description: "conversation.commandEffort", opensMenu: true },
  { name: "/resume", description: "conversation.commandResume", opensMenu: true },
  { name: "/context", description: "conversation.commandContext", opensMenu: true },
  { name: "/help", description: "conversation.commandHelp", opensMenu: true },
];

// matchingSlashCommands は、打ちかけの typed に合う候補を返す。/ で始まり、まだ空白を打っていないあいだだけ出す。
export function matchingSlashCommands(typed: string): readonly SlashCommand[] {
  if (!typed.startsWith("/") || /\s/.test(typed)) return [];
  return slashCommands.filter((command) => command.name.startsWith(typed));
}

// opensMenuByName は、入力欄に打った typed が、メニューを開く組み込みのコマンドそのものかを返す。引数を付けたコマンド
// （/model opus など）は、メニューを開かずに動く。
export function opensMenuByName(typed: string): boolean {
  return slashCommands.some((command) => command.opensMenu && command.name === typed.trim());
}
