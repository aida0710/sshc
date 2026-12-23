// ダウンロードの一時ファイル（OPFSの part file）は、同じアドレスを開いているすべてのタブと、すべてのsshcエンジンの一覧から
// 見える。どれかの画面が使っているあいだは、Web Locks の共有のロックで印を付ける。ページを閉じると、ブラウザがロックを返す。
const partFileLockName = (id: string) => `sshc.sftp-part.${id}`;

function webLocks(): LockManager | undefined {
  return globalThis.navigator?.locks;
}

// holdPartFile は、一時ファイルを使っている印を付け、外すための関数を返す。
export async function holdPartFile(id: string): Promise<() => void> {
  const locks = webLocks();
  if (locks === undefined) return () => undefined;
  return new Promise((resolve, reject) => {
    locks.request(partFileLockName(id), { mode: "shared" }, () => new Promise<void>((release) => { resolve(release); })).catch(reject);
  });
}

// whenPartFileUnused は、どの画面も一時ファイルを使っていないときだけ remove を実行する。
export async function whenPartFileUnused(id: string, remove: () => Promise<void>): Promise<void> {
  const locks = webLocks();
  if (locks === undefined) return remove();
  await locks.request(partFileLockName(id), { ifAvailable: true }, (lock) => lock === null ? undefined : remove());
}
