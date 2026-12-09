// homeRelativeDirectory は、フォルダ directory がホームフォルダ home の下なら、~ で始まる形にする。セッションの名前と
// 行のカードと同じ書き方にそろえる。sshc エンジンは自分の知っているフォルダを縮める（internal/terminal/home_directory.go
// の HomeRelativeDirectory）。これは、画面がシェルから自分で読んだフォルダ（コマンドごとの OSC 7 と OSC 9;9）を同じ
// 規則で縮める。/home/aida2 は /home/aida の下ではない。
export function homeRelativeDirectory(directory: string, home: string | undefined): string {
  if (home === undefined || home === "" || directory === "") return directory;
  if (isWindowsDrivePath(windowsPathOf(directory)) && isWindowsDrivePath(home)) return windowsHomeRelativeDirectory(directory, home);
  const trimmed = home.replace(/\/+$/u, "");
  if (trimmed === "") return directory;
  if (directory === trimmed) return "~";
  if (directory.startsWith(`${trimmed}/`)) return `~${directory.slice(trimmed.length)}`;
  return directory;
}

// windowsPathOf は、OSC 7 と SFTP が Windows のドライブのパスに付ける先頭の / を外す（/C:/Users → C:/Users）。
function windowsPathOf(path: string): string {
  return /^\/[A-Za-z]:(?:[/\\]|$)/u.test(path) ? path.slice(1) : path;
}

function isWindowsDrivePath(path: string): boolean {
  return /^[A-Za-z]:(?:[/\\]|$)/u.test(path);
}

// Windows のパスは大文字と小文字を区別せず、区切りは / も \ も使われるので、そろえてから比べ、縮めたものは / で
// 区切って出す。ホームの下でなければ、directory をそのまま返す。
function windowsHomeRelativeDirectory(directory: string, home: string): string {
  const path = windowsPathOf(directory).replaceAll("\\", "/");
  const base = home.replaceAll("\\", "/").replace(/\/+$/u, "");
  if (path.length < base.length || path.slice(0, base.length).toLowerCase() !== base.toLowerCase()) return directory;
  const rest = path.slice(base.length);
  if (rest === "") return "~";
  if (rest.startsWith("/")) return `~${rest}`;
  return directory;
}
