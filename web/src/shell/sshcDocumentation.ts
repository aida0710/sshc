import type { Locale } from "../i18n/locale";

// sshc のユーザー向けドキュメントのサイト（pages/ を公開したもの）。画面から手順のページを開くリンクは、
// この下を指す。
const documentationSiteURL = "https://aida0710.github.io/sshc";

// 日本語のページはサイトの直下に、英語のページは /en の下にある（pages/.vitepress/config.ts）。
const localeDirectories: Record<Locale, string> = { ja: "", en: "/en" };

// tailscaleGuidePage は、Tailscale のキーの準備から接続までの手順のページである（pages/vpn/tailscale.md）。
export const tailscaleGuidePage = "/vpn/tailscale";

// documentationPageURL は、画面の言語で書かれたドキュメントのページの URL を返す。page は `/` で始める。
export function documentationPageURL(locale: Locale, page: string): string {
  return `${documentationSiteURL}${localeDirectories[locale]}${page}`;
}
