import type { KnownHostEntry } from "../api/knownHosts";
import type { Translate } from "../i18n/context";

// ハッシュ化した行からホスト名は読み取れない。保存した接続先の鍵なら、sshc エンジンがその接続名を返す。
function savedConnections(entry: KnownHostEntry): string[] {
  return entry.aliases ?? [];
}

// knownHostName は、known_hosts の行がどのホストの鍵かを、一覧と操作の名前に出す文にする。
export function knownHostName(t: Translate, entry: KnownHostEntry): string {
  if (!entry.hashed) return entry.hosts.join(", ");
  const aliases = savedConnections(entry);
  return aliases.length === 0 ? t("kh.hashed") : t("kh.hashedFor", { aliases: aliases.join(", ") });
}

// removalQuestion は、行を削除する前の確認の文にする。どのホストの鍵か分からない行では、分からないことを言う。
export function removalQuestion(t: Translate, entry: KnownHostEntry): string {
  const { line, fingerprint } = entry;
  if (entry.hashed && savedConnections(entry).length === 0) return t("kh.confirmRemoveUnnamed", { line, fingerprint });
  return t("kh.confirmRemove", { host: knownHostName(t, entry), line, fingerprint });
}
