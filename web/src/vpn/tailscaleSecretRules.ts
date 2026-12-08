import { utf8Length } from "./utf8Length";
import type { VPNFieldError } from "./vpnFieldErrors";
import type { VPNSecretKey } from "./vpnSecretRules";

// Tailscale のキー（認証キーか、OAuthクライアントのシークレット）を、送る前に engine と同じ順番で
// 確かめる。
//
// 規則の正本は Go（internal/vpn/tailscale.go の validateSecrets）にある。長さの上限は engine と
// API（api/openapi.yaml の VPNSecrets）と同じ値で、engine と同じく UTF-8 のバイト数で数える。

// maxAuthKeyLength は、キーの長さの上限である（API と同じ値）。
const maxAuthKeyLength = 256;
// authKeyForm は、キーの書き方である（空白を含まない、印字できる ASCII）。
const authKeyForm = /^[!-~]+$/;
// authKeyAttributeMark は、キーに書けない字である。tailscale は、OAuthクライアントのシークレットの
// `?` の後ろを指定として読み、シークレットの送り先を変えられる。
const authKeyAttributeMark = "?";
// oauthSecretPrefix は、OAuthクライアントのシークレットの先頭である。
const oauthSecretPrefix = "tskey-client-";

export type TailscaleSecretsDraft = {
  authKey: string;
  // stored は、保存済みで、空欄なら engine がそのまま使うシークレットである。
  stored: ReadonlySet<VPNSecretKey>;
  // tags は、マシンに付けるタグである。
  tags: string[];
};

// isTailscaleOAuthSecret は、キーが OAuthクライアントのシークレットかを返す。
function isTailscaleOAuthSecret(authKey: string): boolean {
  return authKey.startsWith(oauthSecretPrefix);
}

// tailscaleSecretsFieldError は、キーを送れないなら、その項目と理由を返す。
//
// OAuthクライアントのシークレットは、タグが無いと認証キーへ交換できない。保存済みのキーの
// 種類は画面からは分からないので、空欄のまま送るときのタグは engine だけが確かめる。
export function tailscaleSecretsFieldError({ authKey, stored, tags }: TailscaleSecretsDraft): VPNFieldError | null {
  const field = "secrets.tailscaleAuthKey";
  if (authKey === "") return stored.has("tailscaleAuthKey") ? null : { field, reason: "required" };
  if (utf8Length(authKey) > maxAuthKeyLength) return { field, reason: "too_long", limit: maxAuthKeyLength };
  if (!authKeyForm.test(authKey) || authKey.includes(authKeyAttributeMark)) return { field, reason: "format" };
  return isTailscaleOAuthSecret(authKey) && tags.length === 0 ? { field: "tailscale.tags", reason: "required" } : null;
}
