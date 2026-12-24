import { failureCode } from "../api/client";
import type { SftpApi } from "./api";

// ensureRemoteFolder は、転送先のフォルダを作る。もうあるフォルダは、そのまま使う。
export async function ensureRemoteFolder(sftpApi: Pick<SftpApi, "mkdir">, alias: string, path: string): Promise<void> {
  try {
    await sftpApi.mkdir(alias, path);
  } catch (error) {
    if (failureCode(error) !== "sftp_exists") throw error;
  }
}
