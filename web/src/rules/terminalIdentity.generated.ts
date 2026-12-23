// 生成物である。手で編集しない。
//
// 出どころは internal/terminal/identity.go で、配っているのは cmd/rulegen である。
// 変えるならあちらを変えて make generate を走らせること。

// 中のプログラムに伝えるターミナルの名前ごとの、名前とバージョンの問い合わせ（XTVERSION）への返事。
export const terminalVersionReplies = {
  ghostty: "ghostty 1.3.1",
  kitty: "kitty(0.46.2)",
  iterm2: "iTerm2 3.6.6",
} as const;
