import { useEffect, useState } from "react";
import { groupCreationRequest, type ConfigApi, type Overview } from "../api/config";
import { toProblem } from "../api/guards";
import { useTranslate } from "../i18n/context";
import { isNameTaken } from "../rules/duplicateNames";
import { groupAncestry } from "../rules/groupPath";
import { saveProblemMessage } from "../ui/saveProblemMessage";
import { usePendingAction } from "../ui/usePendingAction";
import { useToast } from "../ui/useToast";

export type GroupFromFolder = {
  // creating は、グループの作成を待っているフォルダ。待っていなければ null。
  creating: string | null;
  // failure は、最後に作成できなかったフォルダと、その理由の文。
  failure: { folder: string; message: string } | null;
  create: (folder: string) => void;
};

type GroupFromFolderOptions = {
  config: Pick<ConfigApi, "overview" | "save">;
  // refreshKeys は、鍵の一覧を読み直す。~/.ssh/config に Include 行が増えると、鍵の参照元の行番号が変わるためである。
  refreshKeys: () => Promise<void>;
  // onOverviewRead は、作成したあとに読み直した設定を渡す。鍵の画面のグループの一覧と移動先は、この設定から作る。
  onOverviewRead: ((overview: Overview) => void) | undefined;
};

// groupsForFolder は、folder をグループにするときに作成するグループを、親から順に返す。
//
// work/ci を作成すると、sshcエンジンは connections/work/ も作る。work を宣言しないままにすると、Connections の
// 「フォルダの確認」に、対応の要る注意が1つ増える。そのため、新しくできる親も作成する。connections/ に前からある
// 宣言していない親は、作成しない。その中の設定ファイルが、頼んでいないのに読み込まれ始めるためである。
function groupsForFolder(overview: Overview, folder: string): string[] {
  const settledNames = [
    ...overview.groups.map((group) => group.name),
    ...(overview.metadata.groups ?? []).map((group) => group.name),
    ...overview.notices.flatMap((notice) => notice.code === "group_not_declared" && notice.detail !== undefined ? [notice.detail] : []),
  ];
  const newParents = groupAncestry(folder).slice(1).filter((parent) => !isNameTaken(parent, settledNames));
  return [...newParents.reverse(), folder];
}

// useGroupFromFolder は、グループとして宣言していない鍵のフォルダ（keys/<フォルダ>/）と同じ名前のグループを作成する。
// Connections の「フォルダの確認」と同じ保存要求（groupCreationRequest）を送る。
export function useGroupFromFolder({ config, refreshKeys, onOverviewRead }: GroupFromFolderOptions): GroupFromFolder {
  const t = useTranslate();
  const showToast = useToast();
  const creation = usePendingAction<string>();
  const [failure, setFailure] = useState<GroupFromFolder["failure"]>(null);
  // 読み直した設定は、state に入れてから渡す。待っているあいだに画面が別のsshcエンジンへ替わると、この画面は
  // 取り除かれ、前のエンジンの設定を渡さずに済む。
  const [overviewAfterCreation, setOverviewAfterCreation] = useState<Overview | null>(null);
  useEffect(() => {
    if (overviewAfterCreation !== null) onOverviewRead?.(overviewAfterCreation);
  }, [overviewAfterCreation, onOverviewRead]);

  async function saveGroup(folder: string) {
    // 鍵の画面はグループの名前しか持たない。保存要求には、ほかのグループの色や既定値も要る。
    const overview = await config.overview();
    // ほかの画面やCLIで、もうグループになっていることがある。
    const exists = (overview.metadata.groups ?? []).some((group) => group.name === folder);
    if (!exists) await config.save(groupCreationRequest(overview, groupsForFolder(overview, folder)));
  }

  async function createGroup(folder: string) {
    setFailure(null);
    try {
      await saveGroup(folder);
    } catch (error) {
      setFailure({ folder, message: saveProblemMessage(toProblem(error), t) });
      return;
    }
    try {
      const [overview] = await Promise.all([config.overview(), refreshKeys()]);
      setOverviewAfterCreation(overview);
      showToast(t("keys.folderMadeGroup", { name: folder }), { tone: "success" });
    } catch {
      setFailure({ folder, message: t("keys.refreshFailed") });
    }
  }

  return {
    creating: creation.running,
    failure,
    create: (folder) => void creation.start(folder, () => createGroup(folder)),
  };
}
