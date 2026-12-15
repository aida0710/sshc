import { apiClient } from "./client";
import { localApiBase } from "./remoteEngines";
import type { components } from "./schema";
import { validateOpenAPISchema } from "./validators.generated";

export type DownloadableFont = components["schemas"]["DownloadableFont"];
type FontList = components["schemas"]["FontList"];

// FontsApi は、ダウンロードして使うフォントの API である。字を描くのは手元のブラウザなので、リモートセッションを
// 選んでいても、このマシンの sshc エンジンに頼む。
export type FontsApi = {
  fonts(): Promise<DownloadableFont[]>;
  // download と remove は、始めたあと・消したあとの一覧を返す。
  download(name: string): Promise<DownloadableFont[]>;
  remove(name: string): Promise<DownloadableFont[]>;
  file(digest: string): Promise<ArrayBuffer>;
};

function listed(value: unknown): DownloadableFont[] {
  return validateOpenAPISchema<FontList>("FontList", value).fonts;
}

export const fontsApi: FontsApi = {
  async fonts() {
    return listed(await apiClient.read(`${localApiBase}/fonts`));
  },
  async download(name) {
    return listed(await apiClient.mutate<unknown>(`${localApiBase}/fonts/${encodeURIComponent(name)}/download`, { method: "POST" }));
  },
  async remove(name) {
    return listed(await apiClient.mutate<unknown>(`${localApiBase}/fonts/${encodeURIComponent(name)}`, { method: "DELETE" }));
  },
  async file(digest) {
    return await (await apiClient.readResponse(`${localApiBase}/fonts/files/${digest}`)).arrayBuffer();
  },
};
