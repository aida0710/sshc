import type { HostDetail } from "../api/config";
import type { KeyInventoryResponse } from "../keys/api";
import { directIdentityFields, isConcreteIdentityValue } from "./authenticationPolicy";

const sshDirectory = "~/.ssh/";

// stateDirectory は、鍵の一覧が読まない sshc の状態フォルダ（internal/keys/inventory.go の StateDirectoryName）。
const stateDirectory = "sshc";

// publicKeySuffixes は、接続が鍵の隣で探す公開鍵と証明書の、ファイル名の末尾（internal/sshclient/identity_file.go）。
// 秘密鍵が ssh-agent にだけあるときは、隣のファイルだけで、対応する鍵を使って接続できる。
const publicKeySuffixes = [".pub", "-cert.pub"];

// isIdentityFileMissing は、接続先に指定した鍵のファイルが、隣の公開鍵と証明書も含めて ~/.ssh に無いかを返す。鍵を
// ゴミ箱へ移動しても、接続先の IdentityFile は残る。鍵の一覧から確かめられないとき（~/.ssh の外のパス、%h などの
// トークン、一覧が読まなかったフォルダの中）は、無いとはみなさない。
export function isIdentityFileMissing(
  detail: HostDetail,
  { items, unreadable }: Pick<KeyInventoryResponse, "items" | "unreadable">,
): boolean {
  const path = configuredPathInSSHDirectory(detail);
  if (path === null) return false;
  // ファイルが多すぎて途中までしか読まなかった一覧には、あるファイルも載っていないことがある。
  if (unreadable.some((file) => file.reason === "too_many_files")) return false;
  const usablePaths = [path, ...publicKeySuffixes.map((suffix) => path + suffix)];
  return ![...items, ...unreadable].some((listed) =>
    usablePaths.some((usablePath) => isSameOrInside(usablePath, listed.relativePath)),
  );
}

// configuredPathInSSHDirectory は、接続先に指定した鍵の、~/.ssh からの相対パスを返す。鍵を1つだけ、書いてあるとおりの
// 場所に決まる形で指定していなければ null を返す。
function configuredPathInSSHDirectory(detail: HostDetail): string | null {
  const values = directIdentityFields(detail).flatMap((field) => field.values.filter(isConcreteIdentityValue));
  const value = values[0];
  if (values.length !== 1 || value === undefined || !value.startsWith(sshDirectory)) return null;
  const path = value.slice(sshDirectory.length);
  // 「\」は、Windows ではフォルダの区切りになる。一覧の「/」の区切りとは比べられない。
  if (path.includes("%") || path.includes("${") || path.includes("\\")) return null;
  const segments = path.split("/");
  if (segments[0] === stateDirectory || segments.some((segment) => ["", ".", ".."].includes(segment))) return null;
  return path;
}

// isSameOrInside は、path が listed そのものか、listed の中にあるかを返す。フォルダへのシンボリックリンクと、
// 読めなかったフォルダは、中のファイルを並べずに1件として載る。
function isSameOrInside(path: string, listed: string): boolean {
  return comparablePath(path) === comparablePath(listed) || comparablePath(path).startsWith(`${comparablePath(listed)}/`);
}

// comparablePath は、macOS と Windows のファイルシステムが区別しない違い（大文字と小文字、濁点などの合成と分解）を
// なくす。区別するファイルシステムで、あるファイルを無いと言うことは無い。
function comparablePath(path: string): string {
  return path.normalize("NFC").toLowerCase();
}
