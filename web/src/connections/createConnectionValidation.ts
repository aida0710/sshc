import type { Translate } from "../i18n/context";
import { isValidHostName } from "../rules/rules";
import { nameProblemMessage } from "../ui/nameProblemMessage";

// The four fields of a new connection that are typed in, as the form holds them.
export type CreateConnectionFields = {
  alias: string;
  hostName: string;
  user: string;
  port: string;
};

export type CreateConnectionFieldErrors = Record<keyof CreateConnectionFields, string>;

// aliasFieldProblem は、接続名の欄の誤りを文にする。空ならホスト名から付けるので、ホスト名から名前を付けられない
// ときだけ入力を求める。ホスト名の誤りは、ホスト名の欄に出す。
function aliasFieldProblem(t: Translate, { alias, hostName }: CreateConnectionFields, suggestedAlias: string): string {
  const nameMustBeTyped = isValidHostName(hostName) && suggestedAlias === "";
  if (alias === "" && !nameMustBeTyped) return "";
  return nameProblemMessage(t, "connection", alias);
}

// createConnectionFieldErrors は、入力した名前・ホスト名・ユーザー名・ポートの誤りを
// 項目ごとの文にする。誤りの無い項目は "" である。ユーザー名とポートは空でよい。
export function createConnectionFieldErrors(
  t: Translate,
  fields: CreateConnectionFields,
  suggestedAlias: string,
): CreateConnectionFieldErrors {
  const { hostName, user, port } = fields;
  const parsedPort = Number(port);
  return {
    alias: aliasFieldProblem(t, fields, suggestedAlias),
    hostName: hostName === "" ? t("conn.createHostRequired") : isValidHostName(hostName) ? "" : t("conn.createHostInvalid"),
    user: user !== "" && /[\s\p{Cc}]/u.test(user) ? t("conn.createUserInvalid") : "",
    port: port !== "" && (!/^\d+$/.test(port) || parsedPort < 1 || parsedPort > 65535) ? t("conn.createPortInvalid") : "",
  };
}
