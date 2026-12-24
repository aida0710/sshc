import type { Translate } from "../i18n/context";
import { localHostAlias } from "./localHost";

// connectionName は、画面に出す接続名である。sshcエンジンのマシンのファイルは「ローカル」と呼ぶ。
export function connectionName(t: Translate, alias: string): string {
  return alias === localHostAlias ? t("sftp.local.connection") : alias;
}
