import { createContext, useContext, useEffect, useLayoutEffect, useMemo, type ReactNode } from "react";
import { configApi, createConfigApi, type ConfigApi } from "../api/config";
import { createCredentialsApi, credentialsApi, type CredentialsApi } from "../api/credentials";
import { createDiagnosticsApi, diagnosticsApi, type DiagnosticsApi } from "../api/diagnostics";
import { showForwardedEngine } from "../api/connectionLimit";
import { createKnownHostsApi, knownHostsApi, type KnownHostsApi } from "../api/knownHosts";
import { createVaultApi, vaultApi, type VaultApi } from "../api/vault";
import { createVPNApi, vpnApi, type VPNApi } from "../api/vpn";
import { createKeysApi, keysApi, type KeysApi } from "../keys/api";
import { createRemoteKeysApi, remoteKeysApi, type RemoteKeysApi } from "../remotekeys/api";
import { createSftpApis, thisMachineSftpApis, type SftpApis } from "../sftp/sftpApis";
import { createReadScope } from "../api/readScope";
import { createRecentConnectionsApi, recentConnectionsApi, type RecentConnectionsApi } from "../api/recentConnections";
import { engineApiBase } from "../api/remoteEngines";
import { aboutApi, createAboutApi, type AboutApi } from "../api/about";
import { createSettingsApi, settingsApi, type SettingsApi } from "../api/settings";
import { createSyncApi, syncApi, type SyncApi } from "../api/sync";
import { runTargetTerminalSessionsApi } from "../api/terminalSessions";
import { createUpdateApi, updateApi, type UpdateApi } from "../api/update";
import { createSnippetsApi, snippetsApi, type SnippetsApi } from "../snippets/api";

// EngineApis は、画面が相手にする sshc エンジンの API である。リモートセッションを選んでいる間は、その実行先の
// ものを、このマシンのエンジンの取り次ぎで呼ぶ。画面はまるごとそのエンジンのものになる（設定・同期・更新・
// スニペットも）。設定とキー設定のプリセットは、モジュールに1つの店（settingsStore、presetLibrary）が持ち、
// App が選んでいるエンジンへ切り替える。
export type EngineApis = {
  // runTarget は相手のエンジン。null はこのマシン。
  runTarget: string | null;
  config: ConfigApi;
  recentConnections: RecentConnectionsApi;
  keys: KeysApi;
  knownHosts: KnownHostsApi;
  remoteKeys: RemoteKeysApi;
  vpn: VPNApi;
  diagnostics: DiagnosticsApi;
  sftp: SftpApis;
  // secrets は、そのエンジンの Vault と、Vault に入れた値の API である。
  secrets: VaultApi & CredentialsApi;
  // hostDetail は、接続先の詳細が使う、診断と Vault の API である。
  hostDetail: DiagnosticsApi & VaultApi & CredentialsApi;
  snippets: SnippetsApi;
  sync: SyncApi;
  update: UpdateApi;
  about: AboutApi;
  // settings は、設定の画面が使う、背景の画像とシェルの一覧の API である。
  settings: SettingsApi;
};

function engineApisAt(runTarget: string | null, parts: Omit<EngineApis, "runTarget" | "secrets" | "hostDetail"> & { vault: VaultApi; credentials: CredentialsApi }): EngineApis {
  const { vault, credentials, ...apis } = parts;
  const secrets = { ...credentials, ...vault };
  return { runTarget, ...apis, secrets, hostDetail: { ...apis.diagnostics, ...secrets } };
}

const thisMachine = engineApisAt(null, {
  config: configApi, recentConnections: recentConnectionsApi, keys: keysApi, knownHosts: knownHostsApi, remoteKeys: remoteKeysApi, vpn: vpnApi,
  diagnostics: diagnosticsApi, vault: vaultApi, credentials: credentialsApi, sftp: thisMachineSftpApis,
  snippets: snippetsApi, sync: syncApi, update: updateApi, about: aboutApi, settings: settingsApi,
});

const EngineApisContext = createContext<EngineApis>(thisMachine);

// useEngineApisOf は、runTarget の API を作る。全体で1つの宛先を切り替えるのではなく、部品の木に渡す。
// 実行先を替える前に始めた操作は、替えたあとも、始めたときのエンジンへ続きを送る。
// 実行先を離れるときは、画面を描くための読み取りのうち、まだ答えを待っているものを終わらせる（useRunTargetApis と
// 同じ理由）。操作の途中で読むもの（保存の前の設定のファイル、Vault に入れた値の一覧、SFTP のフォルダ）は、
// 終わらせると操作が半端に止まるので、reads を渡さない。
//
// 実行先の Vault のロックを解除したら、API を作り直す（vaultRevision）。ロック中に読めなかった画面が、
// 新しい API を見て読み直す。
export function useEngineApisOf(runTarget: string | null, vaultRevision = 0): EngineApis {
  const reads = useMemo(() => runTarget === null ? undefined : createReadScope(), [runTarget]);
  const apis = useMemo((): EngineApis => {
    if (runTarget === null) return thisMachine;
    const base = engineApiBase(runTarget);
    return engineApisAt(runTarget, {
      config: createConfigApi(base, reads), recentConnections: createRecentConnectionsApi(base, reads),
      keys: createKeysApi(base, reads), knownHosts: createKnownHostsApi(base, reads), remoteKeys: createRemoteKeysApi(base), vpn: createVPNApi(base, reads),
      diagnostics: createDiagnosticsApi(base), vault: createVaultApi(base, reads), credentials: createCredentialsApi(base),
      sftp: createSftpApis(base), snippets: createSnippetsApi(base, reads), sync: createSyncApi(base, reads), update: createUpdateApi(base, reads),
      about: createAboutApi(base, reads), settings: createSettingsApi(base, () => runTargetTerminalSessionsApi(runTarget, reads).shellProfiles(), reads),
    });
    // vaultRevision は、作り直すきっかけとしてだけ使う。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reads, runTarget, vaultRevision]);
  // 画面が読み始める（部品の useEffect）より先に伝える。
  useLayoutEffect(() => showForwardedEngine(runTarget), [runTarget]);
  useEffect(() => () => reads?.end(), [reads]);
  return apis;
}

export function EngineApisProvider({ apis, children }: { apis: EngineApis; children: ReactNode }) {
  return <EngineApisContext.Provider value={apis}>{children}</EngineApisContext.Provider>;
}

// useEngineApis は、この部品の木が相手にする sshc エンジンの API を返す。Provider の外（部品だけを描く
// 単体テスト）では、このマシンのものを返す。
export function useEngineApis(): EngineApis {
  return useContext(EngineApisContext);
}
