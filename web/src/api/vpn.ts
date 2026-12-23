import { localApiBase } from "./remoteEngines";
import { apiClient } from "./client";
import { readOptions, type ReadScope } from "./readScope";
import { issueAction, postJSON, putJSON } from "./guards";
import type { components } from "./schema";
import { unattendedRequest } from "./unattendedRequest";
import { validateOpenAPISchema } from "./validators.generated";
import { vpnProblemCodes } from "../vpn/vpnRefusals";

export type VPNOverview = components["schemas"]["VPNOverview"];
export type VPNProfileStatus = components["schemas"]["VPNProfileStatus"];
export type VPNProfile = components["schemas"]["VPNProfile"];
export type VPNSecrets = components["schemas"]["VPNSecrets"];
export type VPNLogs = components["schemas"]["VPNLogs"];

// VPN_REVEAL_ACTION_KIND は、保存済みのシークレットを取り出す確認の種類である（engine と同じ語）。
export const VPN_REVEAL_ACTION_KIND = "vpn_profile.reveal";

// VPNOverviewOptions は、一覧の読み方である。waitForRoutes が false なら、sshcエンジンは
// ルートの状態を docker から読むのを待たずに答え、まだ確かめていなければ checking を付ける。
export type VPNOverviewOptions = { waitForRoutes?: boolean };

// ひとつのSSH接続だけを専用のVPNへ通すルート。トンネルはengineが持つコンテナの
// 中にあり、ブラウザは設定と状態だけを扱う。シークレットは保存のときに送り、一覧と保存の
// 応答には現れない。編集で見せるときだけ、確認のトークンを添えて取り出す。接続へ
// プロファイルを付けるのは、接続の設定（Connections）である。
export type VPNApi = {
  vpnOverview(options?: VPNOverviewOptions): Promise<VPNOverview>;
  // createVPNProfile は新しいプロファイルを作る。同じ名前があれば engine が断る。
  createVPNProfile(profile: VPNProfile, secrets: VPNSecrets): Promise<VPNOverview>;
  // saveVPNProfile は保存済みのプロファイルを更新する。送らなかったシークレットは
  // 保存済みの値を残す。方式を変えたときは、新しい方式のシークレットが要る。
  saveVPNProfile(profile: VPNProfile, secrets: VPNSecrets): Promise<VPNOverview>;
  // revealVPNSecrets は、保存済みのシークレットのうち、プロファイルの方式が使うものを返す。
  // 編集のフォームへ入れるためだけに使い、ほかへ持ち回らない。
  revealVPNSecrets(name: string): Promise<VPNSecrets>;
  removeVPNProfile(name: string): Promise<VPNOverview>;
  renameVPNProfile(from: string, to: string): Promise<VPNOverview>;
  vpnLogs(name: string): Promise<VPNLogs>;
  startVPNRoute(name: string): Promise<VPNOverview>;
  // disconnectVPNRoute は、ユーザーの求めでルートを切断する。sshcエンジンは切断したことを
  // 覚え、そのルートを通っていた接続の自動再接続ではルートを起動し直さない。
  disconnectVPNRoute(name: string): Promise<VPNOverview>;
};

function validateOverview(value: unknown): VPNOverview {
  return validateOpenAPISchema<VPNOverview>("VPNOverview", value);
}

function validateSecrets(value: unknown): VPNSecrets {
  return validateOpenAPISchema<VPNSecrets>("VPNSecrets", value);
}

function validateLogs(value: unknown): VPNLogs {
  return validateOpenAPISchema<VPNLogs>("VPNLogs", value);
}

function profilePath(base: string, name: string): string {
  return `${base}/vpn/profiles/${encodeURIComponent(name)}`;
}

// ルートの失敗は、この画面が自分で説明する。Dockerが無いことも、VPNの接続に
// 失敗したことも、ユーザーが次に何をするかを決める情報である。
const locallyExplainedVPNFailures = vpnProblemCodes;

// createVPNApi is this API of the engine at base (engineApiBase): this machine's, or a run target's as this
// machine's engine forwards it.
export function createVPNApi(base: string, reads?: ReadScope): VPNApi {
  return {
    async vpnOverview(options = {}) {
      const path = options.waitForRoutes === false ? `${base}/vpn?waitForRoutes=false` : `${base}/vpn`;
      return validateOverview(await apiClient.read(path, { ...readOptions(reads), ...unattendedRequest }));
    },
    async createVPNProfile(profile, secrets) {
      return validateOverview(
        await postJSON<unknown>(`${base}/vpn/profiles`, { profile, secrets }, { locallyHandledCodes: locallyExplainedVPNFailures }),
      );
    },
    async saveVPNProfile(profile, secrets) {
      return validateOverview(
        await putJSON<unknown>(profilePath(base, profile.name), { profile, secrets }, locallyExplainedVPNFailures),
      );
    },
    async revealVPNSecrets(name) {
      const token = await issueAction(VPN_REVEAL_ACTION_KIND, name, base);
      return validateSecrets(
        await apiClient.mutate<unknown>(`${profilePath(base, name)}/reveal`, {
          method: "POST",
          headers: { "X-SSHC-Action": token },
        }, { locallyHandledCodes: locallyExplainedVPNFailures }),
      );
    },
    async removeVPNProfile(name) {
      return validateOverview(
        await apiClient.mutate<unknown>(profilePath(base, name), { method: "DELETE" }, {
          locallyHandledCodes: locallyExplainedVPNFailures,
        }),
      );
    },
    async renameVPNProfile(from, to) {
      return validateOverview(
        await postJSON<unknown>(`${profilePath(base, from)}/rename`, { name: to }, { locallyHandledCodes: locallyExplainedVPNFailures }),
      );
    },
    async vpnLogs(name) {
      return validateLogs(
        await apiClient.read(`${profilePath(base, name)}/logs`, {
          ...readOptions(reads),
          locallyHandledCodes: locallyExplainedVPNFailures,
        }),
      );
    },
    async startVPNRoute(name) {
      return validateOverview(
        // 本文は送らない。openapi はこの操作に本文を定めておらず、JSON を付けると
        // 送る前の検査（validateAPIRequest）が断る。
        await apiClient.mutate<unknown>(`${profilePath(base, name)}/route`, { method: "POST" }, {
          locallyHandledCodes: locallyExplainedVPNFailures,
        }),
      );
    },
    async disconnectVPNRoute(name) {
      return validateOverview(
        await apiClient.mutate<unknown>(`${profilePath(base, name)}/route`, { method: "DELETE" }, {
          locallyHandledCodes: locallyExplainedVPNFailures,
        }),
      );
    },
  };
}

export const vpnApi = createVPNApi(localApiBase);
