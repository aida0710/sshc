import type { KnownHostEntry } from "../api/knownHosts";

// known_hosts の行の先頭に付く印（sshd(8) の SSH_KNOWN_HOSTS FILE FORMAT）。印の無い行は、ホストの鍵そのものを信頼する。
const revokedMarker = "@revoked";
const certificateAuthorityMarker = "@cert-authority";

// ssh は、失効の行の鍵を提示するホストへの接続を拒否する。信頼している鍵には数えない。
export function isRevokedKey(entry: KnownHostEntry): boolean {
  return entry.marker === revokedMarker;
}

// ssh は、認証局の行の鍵が署名した証明書を提示するホストを信頼する。
export function isCertificateAuthority(entry: KnownHostEntry): boolean {
  return entry.marker === certificateAuthorityMarker;
}
