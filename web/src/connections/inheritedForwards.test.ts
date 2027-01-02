import { describe, expect, it } from "vitest";
import type { HostDetail, Overview } from "../api/config";
import { inheritedForwards } from "./inheritedForwards";

const configFile = { path: "config", absolute: "/home/tester/.ssh/config" };
const hostFile = { path: "connections/work/eu/mirage.conf", absolute: "/home/tester/.ssh/connections/work/eu/mirage.conf" };
const groupsFile = { path: "groups.sshc.conf", absolute: "/home/tester/.ssh/groups.sshc.conf" };

type Entry = HostDetail["effective"]["entries"][number];

// sshcエンジンは、転送の値を1つの文字列につないで返す。
function effectiveForward(value: string, source: Entry["source"], keyword = "LocalForward"): Entry {
  return { keyword, values: [value], source };
}

function detailWith(entries: Entry[]): HostDetail {
  return {
    form: {
      entry: { identity: { path: hostFile.path, alias: "mirage" }, file: hostFile, line: 1, patterns: ["mirage"], editable: true, group: "work/eu" },
      fields: [
        { line: 2, keyword: "HostName", values: ["mirage.example"], category: "basic", editable: true },
        { line: 3, keyword: "LocalForward", values: ["8080", "127.0.0.1:80"], category: "advanced", editable: true },
      ],
      raw: "Host mirage\n\tHostName mirage.example\n\tLocalForward 8080 127.0.0.1:80\n", comment: "", commentLines: 0,
    },
    metadata: { identity: { path: hostFile.path, alias: "mirage" } },
    effective: { alias: "mirage", entries },
    file: { file: hostFile, contents: "", digest: "digest", editable: true, exists: true },
  };
}

function overviewWith(groups: { name: string; forwards: string[][] }[]): Pick<Overview, "groups" | "metadata"> {
  return {
    metadata: { schemaVersion: 10, groupsFile: groupsFile.path, presets: [{ id: "default" }] },
    groups: groups.map(({ name, forwards }) => ({
      name, directory: `connections/${name}`, keyDirectory: `keys/${name}`, memberCount: 1, directoryPresent: true,
      settings: forwards.map((values) => ({ keyword: "LocalForward", values })),
    })),
  };
}

describe("inheritedForwards", () => {
  it("接続先のブロックの転送は数えず、外から継承する転送だけを、値を待ち受けと転送先に分けて返す", () => {
    const detail = detailWith([
      effectiveForward("8080 127.0.0.1:80", { ...hostFile, line: 3, condition: "Host mirage" }),
      effectiveForward("1080", { ...configFile, line: 12, condition: "Host *" }, "DynamicForward"),
      { keyword: "User", values: ["deploy"], source: { ...configFile, line: 13, condition: "Host *" } },
    ]);
    expect(inheritedForwards(detail, overviewWith([]))).toEqual([
      { keyword: "DynamicForward", values: ["1080"], origin: { group: "", heading: "Host *", file: "config", line: 12 } },
    ]);
  });

  it("グループの設定から継承する転送には、親のグループのものも含めて、そのグループの名前を付ける", () => {
    const inGroupsFile = (line: number) => ({ ...groupsFile, line, condition: "Host mirage" });
    const detail = detailWith([
      effectiveForward("8080 eu.example:80", inGroupsFile(7)),
      effectiveForward("9090 shared.example:90", inGroupsFile(8)),
      effectiveForward("9090 shared.example:90", inGroupsFile(12)),
    ]);
    const overview = overviewWith([
      { name: "work", forwards: [["9090", "shared.example:90"]] },
      { name: "work/eu", forwards: [["8080", "eu.example:80"], ["9090", "shared.example:90"]] },
      { name: "lab", forwards: [["8080", "eu.example:80"]] },
    ]);
    expect(inheritedForwards(detail, overview).map(({ origin }) => [origin.line, origin.group])).toEqual([
      [7, "work/eu"], [8, "work/eu"], [12, "work"],
    ]);
  });

  it("~/.sshの外のファイルから継承する転送は、絶対パスで示す", () => {
    const detail = detailWith([effectiveForward("8080 127.0.0.1:81", { absolute: "/etc/ssh/shared.conf", line: 1 })]);
    expect(inheritedForwards(detail, overviewWith([]))).toEqual([
      { keyword: "LocalForward", values: ["8080", "127.0.0.1:81"], origin: { group: "", heading: "", file: "/etc/ssh/shared.conf", line: 1 } },
    ]);
  });
});
