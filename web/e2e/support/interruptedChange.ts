import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import { join } from "node:path";
import type { Installation } from "./environment";

const ownerReadWrite = 0o600;

// transactionIdentifier は、sshc エンジンと同じ、始めた時刻（UTC）と乱数の形の ID を作る。
function transactionIdentifier(startedAt: string): string {
  return `${startedAt.replace(/[-:Z]/gu, "")}-5a5a5a5a`;
}

export type InterruptedChange = {
  // journal は、変更の記録のパス。
  journal: string;
  // writtenFile は、変更を書き終えたファイル。waitingFile は、まだ書いていないファイル。
  writtenFile: string;
  waitingFile: string;
  // leftovers は、この変更のために作られた、対象ではないファイル（控え、書き込む予定の内容、記録）である。
  leftovers: readonly string[];
};

function digest(contents: string): string {
  return createHash("sha256").update(contents).digest("hex");
}

// leaveInterruptedChange は、2つのファイルを書く変更が、1つ目を書いた所で止まった状態を ~/.ssh に作る。sshc エンジンを
// 書き込みの途中で止める代わりに、止まったときに残るものを置く。
export async function leaveInterruptedChange(installation: Installation): Promise<InterruptedChange> {
  const root = join(await realpath(installation.home), ".ssh");
  const startedAt = new Date().toISOString();
  const identifier = transactionIdentifier(startedAt);
  const change = { writtenFile: "config", waitingFile: "conf.d/10-home.conf" };
  const staged = `conf.d/.sshc-${identifier}-staged`;
  const backup = `sshc/backups/${identifier}/${change.writtenFile}`;
  const journal = `sshc/journal/${identifier}.json`;
  const writtenBefore = await installation.read(change.writtenFile);
  const waitingBefore = await installation.read(change.waitingFile);
  const writtenAfter = `${writtenBefore}# written by the interrupted change\n`;
  const waitingAfter = `${waitingBefore}# to be written by the interrupted change\n`;

  await installation.write(change.writtenFile, writtenAfter);
  await installation.write(staged, waitingAfter);
  await installation.write(backup, writtenBefore);
  const entry = { action: "write", hadPrevious: true, mode: ownerReadWrite, previousMode: ownerReadWrite };
  await installation.write(journal, `${JSON.stringify({
    id: identifier,
    version: 2,
    operation: "config.file_raw",
    status: "staged",
    startedAt,
    committed: 1,
    entries: [
      { ...entry, path: join(root, change.writtenFile), backup: join(root, backup), digest: digest(writtenAfter), previousDigest: digest(writtenBefore) },
      {
        ...entry, path: join(root, change.waitingFile), temp: join(root, staged), backup: join(root, "sshc", "backups", identifier, change.waitingFile),
        digest: digest(waitingAfter), previousDigest: digest(waitingBefore),
      },
    ],
  }, null, 2)}\n`);
  return { ...change, journal, leftovers: [staged, backup, journal] };
}
