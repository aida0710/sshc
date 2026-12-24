import type { SyncStatus } from "../api/sync";
import type { Translate } from "../i18n/context";
import type { Locale } from "../i18n/locale";
import { formatDateTime } from "../ui/format";

// describeAutoSync は、止まっても失敗してもいない自動同期の状態を1行にする。オンにしてから最初に確認するまでは最大
// 1分あるので、まだ確認していないことと、オフで動いていないことを言い分ける。
export function describeAutoSync(t: Translate, auto: SyncStatus["auto"], locale: Locale): string {
  if (auto.phase === "running") return t("busy.checking");
  if (auto.at !== undefined) return t("sync.autoLastRan", { at: formatDateTime(auto.at, locale) });
  return t(auto.enabled ? "sync.autoNotChecked" : "sync.autoIdle");
}
