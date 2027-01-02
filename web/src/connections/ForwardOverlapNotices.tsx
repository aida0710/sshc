import { shownFilePath } from "../android/shownFilePath";
import { forwardKindForKeyword, forwardLabelKeys } from "../forwarding/portForwarding";
import { useTranslate, type Translate } from "../i18n/context";
import { fieldErrorText, fieldNoticeText } from "../ui/form";
import { forwardEnds } from "./advancedFields";
import type { ForwardOverlap } from "./forwardOverlaps";

// ForwardOverlapNotices は、ポート転送の表の下に、待ち受けが重なる転送を1組ずつ知らせる。
export function ForwardOverlapNotices({ overlaps }: { overlaps: readonly ForwardOverlap[] }) {
  const t = useTranslate();
  return overlaps.map((overlap) => (
    <p key={`${overlap.onServer}-${overlap.port}`} aria-live="polite" className={`mt-1 [overflow-wrap:anywhere] ${overlap.blocksSave ? fieldErrorText : fieldNoticeText}`}>
      {t(messageKey(overlap), {
        port: overlap.port, forwards: overlap.forwards.map((forward) => forwardName(t, forward)).join(t("conn.forwardSeparator")),
      })}
    </p>
  ));
}

function messageKey({ onServer, forwards }: ForwardOverlap) {
  if (forwards.some((forward) => forward.origin !== null)) {
    return onServer ? "conn.forwardServerPortInherited" : "conn.forwardLocalPortInherited";
  }
  return onServer ? "conn.forwardServerPortRepeated" : "conn.forwardLocalPortRepeated";
}

// forwardName は、文の中で転送を指す、種類と転送先である（SOCKS プロキシには転送先が無い）。継承した転送には、継承元の
// グループの名前か見出しと、ファイルと行を添える。
function forwardName(t: Translate, { keyword, values, origin }: ForwardOverlap["forwards"][number]): string {
  const forward = `${t(forwardLabelKeys[forwardKindForKeyword(keyword) ?? "local"])} ${forwardEnds(values).target}`.trim();
  if (origin === null) return forward;
  const place = { forward, file: shownFilePath(origin.file), line: origin.line };
  if (origin.group !== "") return t("conn.forwardFromGroup", { ...place, group: origin.group });
  return origin.heading === "" ? t("conn.forwardFromFile", place) : t("conn.forwardFromBlock", { ...place, heading: origin.heading });
}
