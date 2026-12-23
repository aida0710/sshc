// Package claudecode は、本物の Claude Code の画面を取り直し、画面を読む判定の見本にする QA である。
//
// sshc は、チャットから問いに答えるためと、tmux の中の問いを知らせるために、Claude Code の画面を読む
// （internal/terminal/claude_code_prompt.go と web/src/conversation の claudeCode*Screen.ts・claudeCodeInputDraft.ts）。
// Claude Code は予告なしに画面の言葉を変えるので、手元の見本だけで確かめていると、新しいバージョンで読めなく
// なったことに気付けない。
//
// make qa-claude-code で実行する。PATH の claude を、一時の HOME、どこにも通らない鍵、手元の偽の Messages API で
// 動かし、画面を見本のフォルダに書いてから、見本を読む Go と Web のテストを流す。モデルにも外のサーバーにも
// 送らない。見本の名前には Claude Code のバージョンが入るので、前のバージョンの見本は残る。
//
// テストが落ちたら、画面の言葉か形が変わっている。足された見本をコミットし、両方の言語の判定を直す。通ったなら、
// 足された見本は消してよい。make test と CI には入れていない。
package claudecode
