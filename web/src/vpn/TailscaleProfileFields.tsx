import type { ReactNode } from "react";
import { useLanguage } from "../i18n/context";
import { documentationPageURL, tailscaleGuidePage } from "../shell/sshcDocumentation";
import { control, touchLinkTarget } from "../ui/form";
import { FieldRow, FieldRowNote } from "../ui/FieldRow";
import { asciiTextEntry } from "../ui/softKeyboard";
import type { VPNProfileDraft } from "./vpnProfileDraft";
import type { VPNSecretKey } from "./vpnSecretRules";

// VPN プロファイルのフォームのうち、Tailscale の欄。サーバーもユーザー名も持たず、tailnet へ
// 参加するキーと、マシンに付けるタグを入力する。

// acceptRoutesChoice は、サブネットのルートを使うかの選択肢の値である。
const acceptRoutesChoice = { on: "on", off: "off" } as const;

// tagsExample は、空のタグの欄に見せる書き方の例である。
const tagsExample = "tag:sshc";

// loginServerExample は、空のコントロールサーバーの欄に見せる書き方の例である。
const loginServerExample = "https://headscale.example.com";

export function TailscaleProfileFields({
  draft,
  errorFor,
  onEdit,
  secretField,
}: {
  draft: VPNProfileDraft;
  // errorFor は、その項目が断られていれば理由の1文を返す。
  errorFor: (field: string) => string | undefined;
  onEdit: <K extends keyof VPNProfileDraft>(key: K) => (value: VPNProfileDraft[K]) => void;
  // secretField は、シークレットの欄を作る。
  secretField: (key: VPNSecretKey, label: string) => ReactNode;
}) {
  const { t, locale } = useLanguage();
  return (
    <>
      {secretField("tailscaleAuthKey", t("vpn.tailscaleAuthKey"))}
      <FieldRowNote>
        <p className="text-xs leading-[18px] text-ink-faint">{t("vpn.tailscaleGuideNote")}</p>
        <a
          href={documentationPageURL(locale, tailscaleGuidePage)}
          target="_blank"
          rel="noopener noreferrer"
          className={`${touchLinkTarget} self-start text-xs text-accent underline`}
        >
          {t("vpn.tailscaleGuideLink")}
        </a>
      </FieldRowNote>
      <FieldRow label={t("vpn.tailscaleTags")} hint={t("vpn.tailscaleTagsHint")} error={errorFor("tailscale.tags")}>
        <input {...asciiTextEntry}
          className={control}
          placeholder={tagsExample}
          value={draft.tags}
          onChange={(event) => onEdit("tags")(event.target.value)}
        />
      </FieldRow>
      <FieldRow label={t("vpn.tailscaleAcceptRoutes")} hint={t("vpn.tailscaleAcceptRoutesHint")}>
        <select
          className={`${control} lg:w-[220px]`}
          value={draft.acceptRoutes ? acceptRoutesChoice.on : acceptRoutesChoice.off}
          onChange={(event) => onEdit("acceptRoutes")(event.target.value === acceptRoutesChoice.on)}
        >
          <option value={acceptRoutesChoice.off}>{t("vpn.tailscaleAcceptRoutesOff")}</option>
          <option value={acceptRoutesChoice.on}>{t("vpn.tailscaleAcceptRoutesOn")}</option>
        </select>
      </FieldRow>
      <FieldRow
        label={t("vpn.tailscaleLoginServer")}
        hint={t("vpn.tailscaleLoginServerHint")}
        error={errorFor("tailscale.loginServer")}
      >
        <input {...asciiTextEntry}
          className={control}
          placeholder={loginServerExample}
          value={draft.loginServer}
          onChange={(event) => onEdit("loginServer")(event.target.value)}
        />
      </FieldRow>
    </>
  );
}
