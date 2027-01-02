import { codeText, type CodeMessages } from "../i18n/codeText";
import type { Translate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import type { KeyReference, KeyVariant } from "./api";


export const noteLabels: Record<string, MessageKey> = {
  fingerprint_unavailable: "keys.noteFingerprintUnavailable",
  symbolic_link: "keys.noteSymbolicLink",
  empty_file: "keys.noteEmptyFile",
  not_regular_file: "keys.noteNotRegularFile",
  comment_not_preserved: "keys.noteCommentNotPreserved",
  unsupported_key_type: "keys.noteUnsupportedKeyType",
};

const keyKindLabels: Record<string, MessageKey> = {
  private_key: "keys.kind.privateKey",
  public_key: "keys.kind.publicKey",
  certificate: "keys.kind.certificate",
  other: "keys.kind.other",
  unreadable: "keys.kind.unreadable",
};

export function describeKeyKind(kind: string, t: Translate): string {
  return t(keyKindLabels[kind] ?? "keys.kind.other");
}

// unreadableReasons は、スキャンが種類を判定しなかったファイルの理由（internal/keys/inventory.go の Reason*）の文である。
const unreadableReasons: CodeMessages = {
  depth_exceeded: "keys.unreadableReason.depthExceeded",
  file_too_large: "keys.unreadableReason.fileTooLarge",
  too_many_files: "keys.unreadableReason.tooManyFiles",
};

export function describeUnreadableReason(reason: string, t: Translate): string {
  return codeText(t, reason, { messages: unreadableReasons, fallback: "keys.unreadableReason.readFailed" });
}

// unresolvedReasons は、設定が指す鍵の場所を決められない理由（internal/keys/references.go の Reason*）の文である。
const unresolvedReasons: CodeMessages = {
  outside_workspace: "keys.unresolvedReason.outsideSSHDirectory",
  relative_path: "keys.unresolvedReason.relativePath",
  unsupported_token: "keys.unresolvedReason.unsupportedToken",
};

export function describeUnresolvedReason(reason: string, t: Translate): string {
  return codeText(t, reason, { messages: unresolvedReasons, fallback: "keys.unresolvedReason.unknown" });
}

// describeReferrer は、鍵を参照している行が設定のどの部分にあるかを返す。Hostのパターンか、Matchの条件である。
// どちらのブロックにも入っていない行には名前が無いので、ブロックの外にあると言う。
export function describeReferrer(reference: KeyReference, t: Translate): string {
  if (reference.hostPatterns.length > 0) return reference.hostPatterns.join(" ");
  return reference.condition === "" ? t("keys.referrerOutsideBlocks") : reference.condition;
}

// describeReferrerWithLocation は、describeReferrer に、その行のファイルと行番号を添える。
export function describeReferrerWithLocation(reference: KeyReference, t: Translate): string {
  return `${describeReferrer(reference, t)} · ${reference.configPath}:${reference.line}`;
}

// The engine names algorithms as internal/keys/material.go does; the page writes them as OpenSSH users
// know them. Ed25519 keys are always 256 bits, so only the others carry their size.
const algorithmNames: Record<string, string> = {
  ed25519: "Ed25519",
  "ed25519-sk": "Ed25519-SK",
  rsa: "RSA",
  ecdsa: "ECDSA",
  "ecdsa-sk": "ECDSA-SK",
};

export function describeAlgorithm(algorithm: string, bits: number): string {
  if (algorithm === "") return "";
  const name = algorithmNames[algorithm] ?? algorithm.toUpperCase();
  return bits > 0 && !algorithm.startsWith("ed25519") ? `${name} ${bits}` : name;
}

// describeKeyVariant は、鍵を作るときの選択肢の名前。同じアルゴリズムがビット数ごとに並ぶので、大きさも書く。
// ssh-keygen で作るハードウェアの鍵は、エンジンが付けた名前のまま出す。
export function describeKeyVariant(variant: KeyVariant): string {
  return variant.inProcess ? describeAlgorithm(variant.algorithm, variant.bits) : variant.label;
}
