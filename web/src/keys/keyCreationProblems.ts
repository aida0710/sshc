import { ApiError } from "../api/client";
import type { CodeMessages } from "../i18n/codeText";
import type { MessageKey } from "../i18n/messages";

// KeyCreationField は、鍵を作るフォームで、直すように言う欄である。
export type KeyCreationField = "fileName" | "comment" | "passphrase";

// KeyCreationProblems は、欄ごとの問題の文。直すところの無い欄は入れない。
export type KeyCreationProblems = Partial<Record<KeyCreationField, MessageKey>>;

// keyCreationFailureMessages は、欄を直しても通らない失敗の文である。
export const keyCreationFailureMessages: CodeMessages = {
  group_not_declared: "refusal.group_not_declared",
  path_not_editable: "refusal.path_not_editable",
};

// maxFileNameLength と maxCommentLength は、api/openapi.yaml の GenerateKeyRequest と HardwareCommandRequest の
// maxLength と同じ。超えた値は送る前の検査で止まり、sshcエンジンが欄を教えることは無いので、ここで調べる。
const maxFileNameLength = 64;
const maxCommentLength = 127;

const longerThan = (value: string, limit: number) => [...value].length > limit;

const invalidComment = ({ hardware }: { hardware: boolean }): MessageKey =>
  hardware ? "keys.hardwareCommentInvalid" : "keys.commentInvalid";

function fileNameProblem(fileName: string): MessageKey | null {
  if (fileName === "") return "keys.fileNameMissing";
  return longerThan(fileName, maxFileNameLength) ? "keys.fileNameInvalid" : null;
}

// unsendableKeyCreationFields は、送る前に分かる欄の問題を返す。
export function unsendableKeyCreationFields({ fileName, comment, choosesPassphrase, hardware }: {
  fileName: string;
  comment: string;
  choosesPassphrase: boolean;
  hardware: boolean;
}): KeyCreationProblems {
  const ofFileName = fileNameProblem(fileName);
  return {
    ...(ofFileName === null ? {} : { fileName: ofFileName }),
    ...(longerThan(comment, maxCommentLength) ? { comment: invalidComment({ hardware }) } : {}),
    ...(choosesPassphrase ? {} : { passphrase: "keys.passphraseMissing" }),
  };
}

// refusedKeyCreationFields は、sshcエンジンが断った理由が欄にあれば、その欄の問題を返す。欄に無ければ null。
export function refusedKeyCreationFields(error: unknown, { hardware }: { hardware: boolean }): KeyCreationProblems | null {
  if (!(error instanceof ApiError)) return null;
  switch (error.code) {
    case "external_change":
      return { fileName: "keys.fileNameTaken" };
    case "passphrase_required":
      return { passphrase: "keys.passphraseMissing" };
    case "invalid_request":
      if (error.problem?.field === "fileName") return { fileName: "keys.fileNameInvalid" };
      if (error.problem?.field === "comment") return { comment: invalidComment({ hardware }) };
      return null;
    default:
      return null;
  }
}
