// storageFailureReasons は、エンジンが ~/.ssh/sshc を読み書きできなかった理由である。code は、何を保存しようとして
// いたかを前に付けたもの（vault_storage_full、browser_registration_storage_full、recovery_storage_full）で返る。
const storageFailureReasons = ["storage_permission_denied", "storage_full", "storage_read_only", "storage_io_failed"] as const;

export type StorageFailureReason = (typeof storageFailureReasons)[number];

// storageFailureReason は、code が保存する場所の問題を表すなら、その理由を返す。
export function storageFailureReason(code: string): StorageFailureReason | null {
  return storageFailureReasons.find((reason) => code.endsWith(`_${reason}`)) ?? null;
}

// isRegistrationFailure は、このブラウザの登録を書き込めなかったか、消せなかったことを表す code かを返す。
export function isRegistrationFailure(code: string): boolean {
  return code.startsWith("browser_registration_");
}

// storageFailureCodes は、subject を保存できなかったことを表す code である。画面が自分で理由を説明するときに、共通の
// 知らせを重ねないために使う。
export function storageFailureCodes(subject: "vault" | "browser_registration" | "recovery"): readonly string[] {
  return storageFailureReasons.map((reason) => `${subject}_${reason}`);
}
