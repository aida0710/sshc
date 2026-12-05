// fileMentionAtEnd は、文の最後の語が `@` で始まる語（Claude Code にファイルを渡す書き方）かを見る。`a@b` のように
// 語の途中にある `@` は渡す書き方ではないので見ない。
const fileMentionAtEnd = /(?:^|\s)@\S+$/u;

// closeFileMention は、最後の語が `@ファイル` の文に空白を1つ足す。Claude Code は `@` に続けて打った語のファイルの
// 候補を入力欄の上に開き、版によっては、開いたまま押した Enter が候補を選ぶだけで、文は送られずに入力欄に残る
// （2.1.295 での報告。2.1.337 では送られた）。空白で候補を閉じてから Enter を押させる。
export function closeFileMention(text: string): string {
  return fileMentionAtEnd.test(text) ? `${text} ` : text;
}
