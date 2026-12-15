import { useRef, useState } from "react";
import type { ConfigApi, Overview } from "../api/config";
import { toProblem } from "../api/guards";
import type { SaveFeedback } from "./pageState";

// 消す前に確かめているファイル。contents は確かめを開いたときに読んだ中身で、保存の前提（base）にもなる。
export type UnreachedFileDeletionTarget = { path: string; contents: string };

// 注意の［削除］が使うもの。deletingPath は、確かめずに消している最中のファイルである（無ければ null）。
export type UnreachedFileDeletionControl = {
  deletingPath: string | null;
  request: (path: string) => void;
};

type UnreachedFileDeletionOptions = {
  // config は、操作する相手の sshc エンジンの API である。
  config: Pick<ConfigApi, "file" | "save">;
  feedback: Pick<SaveFeedback, "setPreview" | "setProblem">;
  reload: () => Promise<Overview | null>;
  onDeleted: (path: string) => void;
};

// useUnreachedFileDeletion は、どのグループの Include 行からも読み込まれていないファイル
// （group_file_unreached）を Connections から消す。空のファイルは失うものが無いので確かめずに消し、
// 中身のあるファイルは中身を見せて確かめる。
export function useUnreachedFileDeletion({ config: configApi, feedback, reload, onDeleted }: UnreachedFileDeletionOptions) {
  const { setPreview, setProblem } = feedback;
  const [deletingPath, setDeletingPath] = useState<string | null>(null);
  // 中身を読んでいる間と消している間の2回目の［削除］は、同じファイルを2回消そうとして断られるので受け付けない。
  const requestInFlight = useRef(false);
  const [confirming, setConfirming] = useState<UnreachedFileDeletionTarget | null>(null);
  // 確かめを開く前からあった失敗は出さず、確かめた削除が断られたときだけ中に出す。
  const [confirmationFailed, setConfirmationFailed] = useState(false);

  // 消せたかを返す。
  async function deleteFile(target: UnreachedFileDeletionTarget): Promise<boolean> {
    try {
      const result = await configApi.save({ kind: "file_delete", path: target.path, base: target.contents });
      setPreview(result.preview);
      setProblem(null);
      await reload();
      onDeleted(target.path);
      return true;
    } catch (error) {
      setPreview(null);
      setProblem(toProblem(error));
      return false;
    }
  }

  async function requestDeletion(path: string) {
    if (requestInFlight.current) return;
    requestInFlight.current = true;
    try {
      const target = { path, contents: (await configApi.file(path)).contents };
      if (target.contents.trim() === "") {
        setDeletingPath(path);
        await deleteFile(target);
        return;
      }
      setConfirmationFailed(false);
      setConfirming(target);
    } catch (error) {
      setProblem(toProblem(error));
    } finally {
      requestInFlight.current = false;
      setDeletingPath(null);
    }
  }

  async function confirm() {
    if (confirming === null) return;
    setConfirmationFailed(false);
    if (await deleteFile(confirming)) setConfirming(null);
    else setConfirmationFailed(true);
  }

  const control: UnreachedFileDeletionControl = {
    deletingPath,
    request: (path) => void requestDeletion(path),
  };
  return { control, confirming, confirmationFailed, confirm, cancel: () => setConfirming(null) };
}
