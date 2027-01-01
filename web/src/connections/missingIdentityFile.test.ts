import { describe, expect, it } from "vitest";
import type { HostDetail } from "../api/config";
import type { KeyInventoryResponse, KeyItem } from "../keys/api";
import { isIdentityFileMissing } from "./missingIdentityFile";

function file(relativePath: string, overrides: Partial<KeyItem> = {}): KeyItem {
  return {
    id: relativePath,
    relativePath,
    kind: "private_key",
    container: "OPENSSH PRIVATE KEY",
    algorithm: "ed25519",
    keyType: "ssh-ed25519",
    bits: 256,
    encrypted: false,
    fingerprint: `SHA256:${relativePath}`,
    comment: "",
    permission: "0600",
    permissionRisk: false,
    references: [],
    notes: [],
    ...overrides,
  };
}

function connectionUsing(...identityFiles: string[]): HostDetail {
  const path = "connections/work/pelican.conf";
  const source = { path, absolute: `/home/tester/.ssh/${path}` };
  return {
    form: {
      entry: { identity: { path, alias: "pelican" }, file: source, line: 1, patterns: ["pelican"], editable: true },
      fields: identityFiles.map((value, index) => ({ line: index + 2, keyword: "IdentityFile", values: [value], category: "basic", editable: true })),
      raw: "Host pelican\n",
      comment: "",
      commentLines: 0,
    },
    metadata: { identity: { path, alias: "pelican" } },
    effective: { alias: "pelican", entries: [] },
    file: { file: source, contents: "Host pelican\n", digest: "digest", editable: true, exists: true },
  };
}

function listing(overrides: Partial<Pick<KeyInventoryResponse, "items" | "unreadable">> = {}) {
  return { items: [file("id_work")], unreadable: [], ...overrides };
}

describe("isIdentityFileMissing", () => {
  it("一覧に無い ~/.ssh の鍵を指定すると、無いとみなす", () => {
    expect(isIdentityFileMissing(connectionUsing("~/.ssh/keys/work/id_gone"), listing())).toBe(true);
  });

  it.each([
    { situation: "一覧にある鍵", identityFile: "~/.ssh/id_work" },
    { situation: "大文字と小文字だけが違う鍵", identityFile: "~/.ssh/ID_Work" },
    { situation: "~/.ssh の外の鍵", identityFile: "/opt/custom/key" },
    { situation: "接続するまで決まらないパス", identityFile: "~/.ssh/id_%h" },
    { situation: "環境変数を含むパス", identityFile: "~/.ssh/${ROLE}" },
    { situation: "途中で上のフォルダへ戻るパス", identityFile: "~/.ssh/../keys/id_gone" },
    { situation: "「\\」で区切ったパス", identityFile: "~/.ssh/keys\\work\\id_gone" },
    { situation: "一覧が読まない状態フォルダの中", identityFile: "~/.ssh/sshc/id_gone" },
    { situation: "none", identityFile: "none" },
  ])("$situationを指定しても、無いとはみなさない", ({ identityFile }) => {
    expect(isIdentityFileMissing(connectionUsing(identityFile), listing())).toBe(false);
  });

  it("鍵を指定していないか2つ指定していると、無いとはみなさない", () => {
    expect(isIdentityFileMissing(connectionUsing(), listing())).toBe(false);
    expect(isIdentityFileMissing(connectionUsing("~/.ssh/id_gone", "~/.ssh/id_lost"), listing())).toBe(false);
  });

  it("秘密鍵と判定されなかったファイルを、無いとはみなさない", () => {
    const items = [file("id_legacy", { kind: "other" })];

    expect(isIdentityFileMissing(connectionUsing("~/.ssh/id_legacy"), listing({ items }))).toBe(false);
  });

  it.each([
    { situation: "公開鍵", relativePath: "id_agent.pub", kind: "public_key" },
    { situation: "証明書", relativePath: "id_agent-cert.pub", kind: "certificate" },
  ])("秘密鍵がssh-agentにだけあり、隣に$situationを置いた鍵を、無いとはみなさない", ({ relativePath, kind }) => {
    const items = [file(relativePath, { kind })];

    expect(isIdentityFileMissing(connectionUsing("~/.ssh/id_agent"), listing({ items }))).toBe(false);
  });

  it("一覧が中を読まなかったフォルダの鍵を、無いとはみなさない", () => {
    const items = [file("shared", { kind: "other", notes: ["symbolic_link"] })];
    const unreadable = [{ relativePath: "keys/a/b/c/d/e/f/g", reason: "depth_exceeded" }];

    expect(isIdentityFileMissing(connectionUsing("~/.ssh/shared/id_team"), listing({ items }))).toBe(false);
    expect(isIdentityFileMissing(connectionUsing("~/.ssh/keys/a/b/c/d/e/f/g/id_deep"), listing({ unreadable }))).toBe(false);
  });

  it("ファイルが多すぎて途中までの一覧では、無いとはみなさない", () => {
    const unreadable = [{ relativePath: "sockets/last", reason: "too_many_files" }];

    expect(isIdentityFileMissing(connectionUsing("~/.ssh/id_gone"), listing({ unreadable }))).toBe(false);
  });
});
