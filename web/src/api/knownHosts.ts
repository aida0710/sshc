import { apiClient } from "./client";
import { readOptions, type ReadScope } from "./readScope";
import { issueAction, postJSON } from "./guards";
import { localApiBase } from "./remoteEngines";
import type { components } from "./schema";
import { validateOpenAPISchema } from "./validators.generated";

export type KnownHostsResponse = components["schemas"]["KnownHostsResponse"];
export type KnownHostEntry = components["schemas"]["KnownHostEntry"];
export type KnownHostsChangeResponse = components["schemas"]["KnownHostsChangeResponse"];
export type KnownHostsScanResponse = components["schemas"]["KnownHostsScanResponse"];
export type KnownHostCandidate = components["schemas"]["KnownHostCandidate"];
// HostKeyChange は、ホスト鍵が変わったので接続しなかった接続先の、今回の鍵と比べた known_hosts の行である。
// ターミナルのセッションと SFTP の接続の試行が返す。
export type HostKeyChange = components["schemas"]["HostKeyChange"];
export type SavedHostKey = components["schemas"]["SavedHostKey"];

const KNOWN_HOSTS_DELETE_ACTION_KIND = "known_hosts.delete";
const KNOWN_HOSTS_SCAN_ACTION_KIND = "known_hosts.scan";
export const KNOWN_HOSTS_ADD_ACTION_KIND = "known_hosts.add";

export type KnownHostAddition = Pick<
  KnownHostCandidate,
  "host" | "port" | "keyType" | "key"
>;

export type KnownHostsApi = {
  knownHosts(query: string): Promise<KnownHostsResponse>;
  deleteKnownHosts(
    entries: { line: number; digest: string }[],
    path: string,
  ): Promise<KnownHostsChangeResponse>;
  scanKnownHosts(host: string, port: number): Promise<KnownHostsScanResponse>;
  addKnownHost(
    candidate: KnownHostAddition,
    expectedFingerprint: string,
    acknowledged: boolean,
  ): Promise<KnownHostsChangeResponse>;
};

function validateKnownHosts(value: unknown): KnownHostsResponse {
  return validateOpenAPISchema<KnownHostsResponse>("KnownHostsResponse", value);
}

function validateChange(value: unknown): KnownHostsChangeResponse {
  return validateOpenAPISchema<KnownHostsChangeResponse>("KnownHostsChangeResponse", value);
}

function validateScan(value: unknown): KnownHostsScanResponse {
  return validateOpenAPISchema<KnownHostsScanResponse>("KnownHostsScanResponse", value);
}

// createKnownHostsApi is the API of the OpenSSH known_hosts files of the engine at base (engineApiBase): reading,
// scanning a host for its keys, and the token-guarded add and delete.
export function createKnownHostsApi(base: string, reads?: ReadScope): KnownHostsApi {
  return {
    async knownHosts(query) {
      return validateKnownHosts(
        await apiClient.read(
          `${base}/known-hosts?query=${encodeURIComponent(query)}`, readOptions(reads),
        ),
      );
    },
    async deleteKnownHosts(entries, path) {
      const token = await issueAction(KNOWN_HOSTS_DELETE_ACTION_KIND, path, base);
      return validateChange(
        await postJSON<unknown>(`${base}/known-hosts/delete`, { entries }, { actionToken: token }),
      );
    },
    async scanKnownHosts(host, port) {
      const token = await issueAction(KNOWN_HOSTS_SCAN_ACTION_KIND, host, base);
      return validateScan(
        await postJSON<unknown>(
          `${base}/known-hosts/scan`,
          { host, port },
          { actionToken: token },
        ),
      );
    },
    async addKnownHost(candidate, expectedFingerprint, acknowledged) {
      const token = await issueAction(
        KNOWN_HOSTS_ADD_ACTION_KIND,
        candidate.host, base);
      return validateChange(
        await postJSON<unknown>(
          `${base}/known-hosts/add`,
          {
            host: candidate.host,
            port: candidate.port,
            keyType: candidate.keyType,
            key: candidate.key,
            expectedFingerprint,
            acknowledged,
          },
          { actionToken: token },
        ),
      );
    },
  };
}

export const knownHostsApi = createKnownHostsApi(localApiBase);

