import type { Translate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { maxAliasLength, maxGroupSegmentBytes, maxKeyFileNameBytes, maxSnippetNameBytes, maxWorkspaceNameCharacters } from "../rules/generated";
import { maxKeyBarPresetNameLength } from "../rules/keyBar.generated";
import {
  aliasProblem,
  credentialNameProblem,
  groupSegmentProblem,
  keyBarPresetNameProblem,
  keyFileNameProblem,
  machineNameProblem,
  maxMachineNameLength,
  maxPresetNameLength,
  paletteNameProblem,
  presetNameProblem,
  shortcutPresetNameProblem,
  snippetNameProblem,
  workspaceNameProblem,
  type KeyFileNameProblem,
} from "../rules/rules";
import { maxShortcutPresetNameLength } from "../rules/shortcuts.generated";
import { characterCountsWithin } from "./characterCounts";

type NameRule = {
  problemOf: (name: string) => KeyFileNameProblem | null;
  requiredKey: MessageKey;
  tooLong: (t: Translate) => string;
};

// lengthNotChecked は、画面が長さを見ない名前の tooLong である。tooLong の問題が出ないので、文は使わない。
const lengthNotChecked = () => "";

const nameRules = {
  // 接続名、グループ、鍵のファイルの名前は英数字だけなので、バイト数の上限がそのまま文字数の上限になる。
  connection: { problemOf: aliasProblem, requiredKey: "conn.createAliasRequired", tooLong: (t) => t("nameProblem.tooLong", { count: maxAliasLength }) },
  // グループの名前は、親を除いた1段だけを見る。
  group: { problemOf: groupSegmentProblem, requiredKey: "nameProblem.empty", tooLong: (t) => t("nameProblem.tooLong", { count: maxGroupSegmentBytes }) },
  keyFile: { problemOf: keyFileNameProblem, requiredKey: "keys.fileNameMissing", tooLong: (t) => t("nameProblem.tooLong", { count: maxKeyFileNameBytes }) },
  workspace: { problemOf: workspaceNameProblem, requiredKey: "nameProblem.empty", tooLong: (t) => t("nameProblem.tooLong", { count: maxWorkspaceNameCharacters }) },
  preset: { problemOf: presetNameProblem, requiredKey: "nameProblem.empty", tooLong: (t) => t("nameProblem.tooLong", { count: maxPresetNameLength }) },
  // shortcutPreset と keyBarPreset は、settings/presetLibrary.ts の PresetChoice と同じ語にする。LibraryPresetChooser が、
  // 扱っている一覧の choice をそのまま渡す。
  shortcutPreset: { problemOf: shortcutPresetNameProblem, requiredKey: "nameProblem.empty", tooLong: (t) => t("nameProblem.tooLong", { count: maxShortcutPresetNameLength }) },
  keyBarPreset: { problemOf: keyBarPresetNameProblem, requiredKey: "nameProblem.empty", tooLong: (t) => t("nameProblem.tooLong", { count: maxKeyBarPresetNameLength }) },
  machine: { problemOf: machineNameProblem, requiredKey: "nameProblem.empty", tooLong: (t) => t("nameProblem.tooLong", { count: maxMachineNameLength }) },
  palette: { problemOf: paletteNameProblem, requiredKey: "nameProblem.empty", tooLong: lengthNotChecked },
  credential: { problemOf: credentialNameProblem, requiredKey: "nameProblem.empty", tooLong: lengthNotChecked },
  // スニペットの名前は日本語でも付けられ、上限はバイトの数なので、入力できる文字数が文字の種類で変わる。
  snippet: {
    problemOf: snippetNameProblem,
    requiredKey: "nameProblem.empty",
    tooLong: (t) => t("nameProblem.tooLongInBytes", characterCountsWithin(maxSnippetNameBytes)),
  },
} as const satisfies Record<string, NameRule>;

type NameKind = keyof typeof nameRules;

// reservedKeys は、sshc か OpenSSH が使う名前を断る文のうち、グループのもの（nameProblem.reserved）と違うものである。
const reservedKeys: Partial<Record<NameKind, MessageKey>> = {
  connection: "nameProblem.reservedConnection",
  keyFile: "nameProblem.reservedKeyFile",
};

// nameProblemMessage は、名前を使用できない理由を、画面に出す文で返す（使用できれば ""）。
export function nameProblemMessage(t: Translate, kind: NameKind, name: string): string {
  const { problemOf, requiredKey, tooLong } = nameRules[kind];
  switch (problemOf(name)) {
    case null: return "";
    case "empty": return t(requiredKey);
    case "characters": return t("nameProblem.characters");
    case "bidirectionalControl": return t("nameProblem.bidirectionalControl");
    case "tooLong": return tooLong(t);
    case "reserved": return t(reservedKeys[kind] ?? "nameProblem.reserved", { name });
    case "publicKeyExtension": return t("nameProblem.publicKeyExtension");
  }
}

// changedNameProblemMessage は、保存済みの項目の名前を編集する欄の文を返す。保存済みの名前 savedName のままなら、新しくは
// 付けられない名前でも誤りとしない。誤りにすると、名前を変えない編集まで保存できなくなる。savedName は、新しい項目なら
// undefined。
export function changedNameProblemMessage(t: Translate, kind: NameKind, { name, savedName }: { name: string; savedName: string | undefined }): string {
  return name === savedName ? "" : nameProblemMessage(t, kind, name);
}

// typedNameProblemMessage は、入力しているあいだ欄の下に出す文を返す。まだ入力していない欄は誤りとしない。
export function typedNameProblemMessage(t: Translate, kind: NameKind, name: string): string {
  return name === "" ? "" : nameProblemMessage(t, kind, name);
}
