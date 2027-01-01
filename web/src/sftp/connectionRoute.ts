import { ApiError } from "../api/client";
import { reservedAliases } from "../rules/generated";

// reservedAliasCode は、接続名が SFTP の API の固定のルートの名前（reservedAliases）なので、要求を送らなかったことを表す。
// engine の code ではなく、画面が投げる。
export const reservedAliasCode = "sftp_alias_reserved";

// connectionRoute は、base の engine で、接続先 alias の SFTP のルートが始まるパスを返す。
//
// 固定のルートと同じ名前の接続先には、要求を送らずに断る。送ると engine は固定のルートで答え、local では、接続先の
// ファイルとしてこのマシンのファイルを返す。この名前は作成と名前の変更で断るので、ここで断るのは、手で書いた設定の
// 接続先である。
export function connectionRoute(base: string, alias: string): string {
  if (reservedAliases.has(alias)) throw new ApiError(reservedAliasCode, 0, null);
  return `${base}/sftp/${encodeURIComponent(alias)}`;
}
