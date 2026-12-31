import type { KnownHostEntry } from "../api/knownHosts";
import { useTranslate } from "../i18n/context";
import { Tag } from "../ui/Tag";
import { isCertificateAuthority, isRevokedKey } from "./knownHostMarker";

// KnownHostMarkerTag は、ホストの鍵を信頼するふつうの行と意味の違う行に、違いを示すバッジを付ける。ふつうの行には何も出さない。
export function KnownHostMarkerTag({ entry }: { entry: KnownHostEntry }) {
  const t = useTranslate();
  if (isRevokedKey(entry)) return <Tag tone="warn">{t("kh.revoked")}</Tag>;
  if (isCertificateAuthority(entry)) return <Tag>{t("kh.certificateAuthority")}</Tag>;
  return null;
}
