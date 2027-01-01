import { failureCode, failurePath } from "../api/client";
import type { Translate } from "../i18n/context";
import { syncPathRefusals, syncRefusals } from "./syncRefusals";

// describeSyncRefusal は、sshcエンジンが断った理由を、画面の文にする。sshcエンジンがファイルを示していれば、そのパスを
// 入れた文にする。表に無い理由では otherwise を返す。
export function describeSyncRefusal(t: Translate, caught: unknown, otherwise: string): string {
  const code = failureCode(caught);
  const path = failurePath(caught);
  const namedWithPath = path === "" ? undefined : syncPathRefusals[code];
  if (namedWithPath !== undefined) return t(namedWithPath, { path });
  const named = syncRefusals[code];
  return named === undefined ? otherwise : t(named);
}
