import { useId } from "react";
import type { VPNProfile } from "../api/vpn";
import { useTranslate } from "../i18n/context";
import { control } from "../ui/form";
import { FieldProblems } from "../ui/FieldProblems";
import { vpnDestinationHostRefusal } from "../vpn/vpnDestination";
import { JumpHostField } from "./JumpHostField";
import { unsavedJumpHops } from "./jumpHops";

type JumpEntry = {
  // value は、下書きの ProxyJump の値である。"" は何も書かない。
  value: string;
  // candidates は、選べる接続名（この接続先自身は除く）。
  candidates: readonly string[];
  // defaultJump は、何も書かないときに効く踏み台である。無ければ ""。
  defaultJump: string;
  // lockedNote は、この欄で変えられない理由である。変えられるなら ""。
  lockedNote?: string;
  error?: string;
  onChange: (value: string) => void;
};

type VPNEntry = {
  // value は、下書きで選んでいるプロファイルの名前である。空はVPNを使わない。
  value: string;
  // profiles は、保存されているVPNプロファイルである。
  profiles: readonly VPNProfile[];
  onChange: (profile: string) => void;
};

// ConnectionRouteFields は、行き先へどう届くかを決める2つの欄（経由する接続先とVPN）である。ホスト名・
// ユーザー・ポートと同じ「接続先」の節に、接続先の追加と編集のどちらでも同じ並びで置く。選べるVPNも選んでいる
// VPNも無ければ、VPNの欄は出さない。
//
// 行き先をホスト名で書いた接続は、プロファイルに VPN 内の DNS サーバーが無いと、接続するときに engine が
// 断る（vpn_destination_invalid の name_needs_dns）。選んだ時点でそのことを注記する。
export function ConnectionRouteFields({ hostName, jump, vpn }: {
  // hostName は、下書きの行き先である。書き方が込み入っていて1つに定まらないときは null。
  hostName: string | null;
  jump: JumpEntry;
  vpn: VPNEntry;
}) {
  const t = useTranslate();
  const ids = { jump: useId(), jumpProblem: useId(), vpn: useId(), vpnProblem: useId() };
  const chosenProfile = vpn.profiles.find((profile) => profile.name === vpn.value);
  const needsDNS = chosenProfile !== undefined && hostName !== null &&
    vpnDestinationHostRefusal(hostName, (chosenProfile.dns ?? []).length > 0) === "name_needs_dns";
  const vpnNote = needsDNS ? t("connection.vpnNeedsDNS", { name: vpn.value }) : "";
  // 別の所で名前を変えたり消したりして残った踏み台は、ssh がホスト名として扱うので、欄の下で知らせる。
  const unsaved = unsavedJumpHops(jump.value, jump.candidates);
  const jumpNote = jump.lockedNote || jump.error || (unsaved.length === 0 ? "" : t("advanced.jumpUnsaved", { names: unsaved.join(", ") }));
  return (
    <div>
      <div className="grid gap-x-2.5 gap-y-2 wide-editor:grid-cols-2 [&>*:only-child]:col-span-full">
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={ids.jump} className="text-xs text-ink-muted">{t("advanced.jumpVia")}</label>
          <JumpHostField id={ids.jump} value={jump.value} candidates={jump.candidates} defaultJump={jump.defaultJump}
            disabled={(jump.lockedNote ?? "") !== ""} describedBy={jumpNote === "" ? undefined : ids.jumpProblem} onChange={jump.onChange} />
        </div>
        {vpn.profiles.length === 0 && vpn.value === "" ? null : (
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={ids.vpn} className="text-xs text-ink-muted">{t("connection.vpnLabel")}</label>
            <select
              id={ids.vpn}
              value={vpn.value}
              aria-describedby={vpnNote === "" ? undefined : ids.vpnProblem}
              onChange={(event) => vpn.onChange(event.target.value)}
              className={control}
            >
              <option value="">{t("connection.vpnNone")}</option>
              {vpn.profiles.map((profile) => <option key={profile.name} value={profile.name}>{profile.name}</option>)}
              {/* 消えたプロファイルを指したままでも、いま何を指しているかは見えるようにする。 */}
              {vpn.value === "" || chosenProfile !== undefined ? null : (
                <option value={vpn.value}>{t("connection.vpnMissing", { name: vpn.value })}</option>
              )}
            </select>
          </div>
        )}
      </div>
      <div aria-live="polite">
        <FieldProblems className="mt-1.5" problems={[
          { id: ids.jumpProblem, field: t("advanced.jumpVia"), text: jumpNote, tone: (jump.error ?? "") === "" ? "notice" : "danger" },
          { id: ids.vpnProblem, field: t("connection.vpnLabel"), text: vpnNote, tone: "notice" },
        ]} />
      </div>
    </div>
  );
}
