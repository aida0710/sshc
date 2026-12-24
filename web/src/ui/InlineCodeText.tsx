// InlineCodeText は、文の中の `…` で囲んだ部分（コマンドなど）を、記号を付けずにコードの字で出す。
export function InlineCodeText({ text }: { text: string }) {
  // 囲んだ部分を取り出す分け方なので、奇数番目がコードになる。
  return text.split(/`([^`]+)`/).map((part, index) =>
    index % 2 === 1 ? <code key={index} className="font-mono">{part}</code> : part,
  );
}
