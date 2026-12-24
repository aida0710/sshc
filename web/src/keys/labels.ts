import type { Translate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import type { KeyVariant } from "./api";


export const noteLabels: Record<string, MessageKey> = {
  fingerprint_unavailable: "keys.noteFingerprintUnavailable",
  symbolic_link: "keys.noteSymbolicLink",
  empty_file: "keys.noteEmptyFile",
  not_regular_file: "keys.noteNotRegularFile",
  comment_not_preserved: "keys.noteCommentNotPreserved",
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
