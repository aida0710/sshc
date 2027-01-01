import { ApiError } from "../api/client";
import type { Translate } from "../i18n/context";
import { maxKeyFileNameBytes } from "../rules/generated";
import { nameProblemMessage } from "../ui/nameProblemMessage";

// KeyCreationField は、鍵を作るフォームで、直すように言う欄である。
export type KeyCreationField = "fileName" | "comment" | "passphrase";

// KeyCreationProblems は、欄ごとの問題の文。直すところの無い欄は入れない。
export type KeyCreationProblems = Partial<Record<KeyCreationField, string>>;

// maxCommentLength は、api/openapi.yaml の GenerateKeyRequest と HardwareCommandRequest の maxLength と同じ。
// 超えた値は送る前の検査で止まり、sshcエンジンが欄を教えることは無いので、ここで調べる。
const maxCommentLength = 127;

const longerThan = (value: string, limit: number) => [...value].length > limit;

const invalidComment = (t: Translate, { hardware }: { hardware: boolean }): string =>
  t(hardware ? "keys.hardwareCommentInvalid" : "keys.commentInvalid", { count: maxCommentLength });

// unsendableKeyCreationFields は、送る前に分かる欄の問題を返す。
export function unsendableKeyCreationFields(t: Translate, { fileName, comment, choosesPassphrase, hardware }: {
  fileName: string;
  comment: string;
  choosesPassphrase: boolean;
  hardware: boolean;
}): KeyCreationProblems {
  const fileNameProblem = nameProblemMessage(t, "keyFile", fileName);
  return {
    ...(fileNameProblem === "" ? {} : { fileName: fileNameProblem }),
    ...(longerThan(comment, maxCommentLength) ? { comment: invalidComment(t, { hardware }) } : {}),
    ...(choosesPassphrase ? {} : { passphrase: t("keys.passphraseMissing") }),
  };
}

// refusedKeyCreationFields は、sshcエンジンが断った理由が欄にあれば、その欄の問題を返す。欄に無ければ null。
export function refusedKeyCreationFields(
  t: Translate,
  error: unknown,
  { hardware }: { hardware: boolean },
): KeyCreationProblems | null {
  if (!(error instanceof ApiError)) return null;
  switch (error.code) {
    case "external_change":
      return { fileName: t("keys.fileNameTaken") };
    case "passphrase_required":
      return { passphrase: t("keys.passphraseMissing") };
    case "invalid_request":
      if (error.problem?.field === "fileName") return { fileName: t("keys.fileNameInvalid", { count: maxKeyFileNameBytes }) };
      if (error.problem?.field === "comment") return { comment: invalidComment(t, { hardware }) };
      return null;
    default:
      return null;
  }
}
