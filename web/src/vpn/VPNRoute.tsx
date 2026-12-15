import { useTranslate } from "../i18n/context";
import { Icon } from "../ui/icons";

type VPNRouteProps = {
  // name は、接続が通るVPNプロファイルの名前である。空なら通らないので何も出さない。
  name: string;
  // leadsToAddress は、すぐ後ろに行き先のアドレスを並べる場所で、「VPN › 行き先」と読ませる矢印を付ける。
  leadsToAddress?: boolean;
  className?: string;
};

// VPNRoute は、この接続がVPNプロファイルのルートを通ることを、接続を見ている場所で示す。接続先の一覧、Home のカード、
// 編集画面の見出し、ターミナルの見出し、SFTP が同じ形で出す。名前の横ではなくアドレスの前に置くのは、長い接続名を
// 削らず、どこを通ってどこへ行くかを1行で読ませるためである。プロファイルの名前は長さが決まらないので、置き場所の幅に
// 合わせて縮み、入りきらない分を「…」にする（全文は title で読める）。
export function VPNRoute({ name, leadsToAddress = false, className = "" }: VPNRouteProps) {
  const t = useTranslate();
  if (name === "") return null;
  return (
    <span data-vpn-route title={t("vpn.routeHint", { name })} className={`inline-flex min-w-0 items-center gap-1 font-sans text-xs font-medium text-accent ${className}`}>
      <Icon name="vpn" className="size-3 shrink-0" />
      <span className="sr-only">{t("vpn.routeLabel")}</span>
      <span className="truncate">{name}</span>
      {leadsToAddress ? <span aria-hidden="true" className="shrink-0 px-0.5 text-ink-faint">›</span> : null}
    </span>
  );
}
