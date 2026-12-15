import { useId } from "react";
import type { VPNProfile } from "../api/vpn";
import { useTranslate } from "../i18n/context";
import { control } from "../ui/form";
import { FieldProblems } from "../ui/FieldProblems";
import { vpnDestinationHostRefusal } from "../vpn/vpnDestination";

type HostVPNProfileFieldProps = {
  // hostName は、下書きの行き先である。書き方が込み入っていて1つに定まらないときは null。
  hostName: string | null;
  // value は、下書きで選んでいるプロファイルの名前である。空はVPNを使わない。
  value: string;
  // profiles は、保存されているVPNプロファイルである。
  profiles: readonly VPNProfile[];
  onChange: (profile: string) => void;
};

// HostVPNProfileField は、この接続を通すVPNプロファイルを選ぶ。行き先へどう届くかを決めるので、ホスト名・
// ユーザー・ポートと同じ「接続先」の節に置く。選べるものも選んでいるものも無ければ、欄ごと出さない。
//
// 行き先をホスト名で書いた接続は、プロファイルに VPN 内の DNS サーバーが無いと、接続するときに engine が
// 断る（vpn_destination_invalid の name_needs_dns）。選んだ時点でそのことを注記する。
export function HostVPNProfileField({ hostName, value: chosen, profiles, onChange }: HostVPNProfileFieldProps) {
  const t = useTranslate();
  const id = useId();
  const problemId = useId();
  if (profiles.length === 0 && chosen === "") return null;
  const chosenProfile = profiles.find((profile) => profile.name === chosen);
  const needsDNS = chosenProfile !== undefined && hostName !== null &&
    vpnDestinationHostRefusal(hostName, (chosenProfile.dns ?? []).length > 0) === "name_needs_dns";
  const label = t("connection.vpnLabel");
  const note = needsDNS ? t("connection.vpnNeedsDNS", { name: chosen }) : "";
  return (
    <div className="mt-2 flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-xs text-ink-muted">{label}</label>
      <select
        id={id}
        value={chosen}
        aria-describedby={note === "" ? undefined : problemId}
        onChange={(event) => onChange(event.target.value)}
        className={control}
      >
        <option value="">{t("connection.vpnNone")}</option>
        {profiles.map((profile) => <option key={profile.name} value={profile.name}>{profile.name}</option>)}
        {/* 消えたプロファイルを指したままでも、いま何を指しているかは見えるようにする。 */}
        {chosen === "" || chosenProfile !== undefined ? null : (
          <option value={chosen}>{t("connection.vpnMissing", { name: chosen })}</option>
        )}
      </select>
      <div aria-live="polite">
        <FieldProblems problems={[{ id: problemId, field: label, text: note, tone: "notice" }]} />
      </div>
    </div>
  );
}
