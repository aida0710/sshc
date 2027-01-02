import { groupCreationRequest, groupsEditRequest, type ConfigApi, type EditRequest, type GroupMetadata, type Overview } from "../api/config";
import { toProblem } from "../api/guards";
import type { SaveFeedback } from "./pageState";

type GroupOperationsOptions = {
  overview: Overview | null;
  feedback: Pick<SaveFeedback, "setPreview" | "setProblem">;
  reload: () => Promise<Overview | null>;
  // rereadOpened は、開いている接続先を読み直す。
  rereadOpened: () => Promise<void>;
  // config は、保存する相手の sshc エンジンの API である。
  config: Pick<ConfigApi, "save">;
};

// createGroupOperations は、Connections 画面から行うグループの作成と、設定・表示順・隠すの保存を持つ。どちらも metadata の
// グループの設定を書き換える操作で、Groups 画面と同じ sshcエンジンの保存を呼ぶ。名前の変更と削除は
// 開いている接続先の場所も変えるので、createConnectionManagement が持つ。
export function createGroupOperations({ config: configApi, overview, feedback, reload, rereadOpened }: GroupOperationsOptions) {
  const { setPreview, setProblem } = feedback;

  // 作成と設定の保存は、読み込んだときのグループの設定を base に送る。ほかで変わっていればサーバーが断る。
  // 作成と並べ替えは入口のファイルの Include の並びも変えるので、そのファイルの接続先を開いていれば読み直す。
  async function saveGroups(requestFor: (read: Overview) => EditRequest): Promise<boolean> {
    if (overview === null) return false;
    try {
      const result = await configApi.save(requestFor(overview));
      setPreview(result.preview);
      setProblem(null);
      await reload();
      await rereadOpened();
      return true;
    } catch (error) {
      setPreview(null);
      setProblem(toProblem(error));
      return false;
    }
  }

  // 宣言だけあって metadata に設定が無いグループは、変えるときに足す。
  function changeGroups(changes: ReadonlyMap<string, Partial<GroupMetadata>>): Promise<boolean> {
    return saveGroups((read) => groupsEditRequest(read, (current) => {
      const known = new Set(current.map((group) => group.name));
      const added = [...changes.keys()].filter((name) => !known.has(name)).map((name) => ({ name }));
      return [...current, ...added].map((group) => ({ ...group, ...changes.get(group.name) }));
    }));
  }

  return {
    createGroup: (name: string) => saveGroups((read) => groupCreationRequest(read, [name])),
    saveGroup: (updated: GroupMetadata) => changeGroups(new Map([[updated.name, updated]])),
    // reorderGroups は、ordersAfterMove が返した兄弟の表示順を書く。
    reorderGroups: (orders: ReadonlyMap<string, number>) =>
      changeGroups(new Map([...orders].map(([name, order]) => [name, { order }]))),
    setGroupHidden: (name: string, hidden: boolean) => changeGroups(new Map([[name, { hidden }]])),
  };
}
