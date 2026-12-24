import type { RemoteEntry } from "./api";

export type LocalTransferFile = { file: File; relativePath: string };

export const remoteEntriesMime = "application/x-sshc-sftp-entries";
// RemoteDragPayload は、ドラッグしている項目である。unsendableNames は、選択していたが、送れない種類なので外したものの名前。
export type RemoteDragPayload = {
  alias: string;
  entries: Array<Pick<RemoteEntry, "name" | "path" | "type" | "size">>;
  unsendableNames: string[];
};

export function safeRelativePath(candidate: string): string | null {
  if (candidate.includes("\\")) return null;
  const normalized = candidate.replace(/^\/+/, "");
  const parts = normalized.split("/");
  if (parts.length === 0 || parts.some((part) => part === "" || part === "." || part === ".." || /[\u0000-\u001f]/.test(part))) return null;
  return parts.join("/");
}

// ancestorPaths は、相対パスの親のフォルダを、浅い順に並べて返す。
export function ancestorPaths(relativePath: string): string[] {
  const folders = relativePath.split("/").slice(0, -1);
  return folders.map((_, index) => folders.slice(0, index + 1).join("/"));
}

export function directoryPaths(files: LocalTransferFile[]): string[] {
  const directories = new Set(files.flatMap((item) => ancestorPaths(item.relativePath)));
  return [...directories].sort((left, right) => left.split("/").length - right.split("/").length || left.localeCompare(right));
}

// 大文字の S と T は、setuid・setgid・sticky だけがあって、実行の権限が無いことを表す（ls と同じ）。
const lettersWithoutExecute = ["-", "S", "T"];

export function symbolicModeToOctal(mode: string): string {
  const permissions = mode.slice(-9);
  if (permissions.length !== 9) return "600";
  const digits = [0, 3, 6].map((offset) => {
    let value = 0;
    if (permissions[offset] === "r") value += 4;
    if (permissions[offset + 1] === "w") value += 2;
    if (!lettersWithoutExecute.includes(permissions[offset + 2] ?? "-")) value += 1;
    return String(value);
  });
  return digits.join("");
}
