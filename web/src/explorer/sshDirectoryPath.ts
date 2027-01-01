// SSH Config のパスの欄は、~/.ssh の中の場所を ~/.ssh からの相対パス（conf.d/30-lab.conf）で指す。シェルと同じ
// 書き方（~/.ssh/conf.d）で入力しても、同じ場所を指す。~ や / や .. で始まるほかのパスは ~/.ssh の外である。
// そのまま送ると、~ という名前のフォルダを ~/.ssh の中に作ることになる。
const sshDirectoryPrefix = "~/.ssh/";
const outsideStart = /^(~(\/|$)|\/|\.\.(\/|$))/;

export type SSHDirectoryPath = { relative: string } | { outside: true };

export function sshDirectoryPath(typed: string): SSHDirectoryPath {
  const trimmed = typed.trim();
  const relative = trimmed.startsWith(sshDirectoryPrefix) ? trimmed.slice(sshDirectoryPrefix.length) : trimmed;
  if (outsideStart.test(relative)) return { outside: true };
  return { relative };
}
