import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { EffectiveChange } from "../api/config";
import { SavePreviewPanel } from "./SavePreview";

// movedSource は、値が同じで、読み込み元だけが before から after へ変わった項目である。
function movedSource(keyword: string, value: string, { before, after }: Record<"before" | "after", { path: string; condition: string }>): EffectiveChange {
  return { keyword, before: [value], after: [value], beforeSources: [before], afterSources: [after] };
}

function renderChanges(changes: EffectiveChange[]) {
  render(<SavePreviewPanel preview={{ operation: "save", diffs: [], effective: [{ alias: "mirage", changes }] }} conflict={null} problem={null} />);
}

function shownChanges(): (string | null)[] {
  return screen.queryAllByRole("listitem").map((item) => item.textContent);
}

const entryFile = { path: "config", condition: "Host mirage" };
const groupFile = { path: "connections/work/config.conf", condition: "Host mirage" };

describe("保存内容の確認の、最終的な設定値", () => {
  it("どの値も同じで書いてあるファイルだけが変わると、項目を並べずに、読み込み元の変化を1行で出す", () => {
    renderChanges([
      movedSource("HostName", "203.0.113.30", { before: entryFile, after: groupFile }),
      movedSource("Port", "2222", { before: entryFile, after: groupFile }),
      movedSource("User", "ops", { before: entryFile, after: groupFile }),
    ]);
    expect(shownChanges()).toEqual(["Same values, read from another place (HostName, Port, User): config → connections/work/config.conf"]);
  });

  it("値の変わった項目は前後の値を出し、値が同じ項目は、読み込み元の変化が同じものをまとめる", () => {
    renderChanges([
      { keyword: "Compression", before: [], after: ["yes"], afterSources: [{ path: "groups.sshc.conf", condition: "Match originalhost mirage" }] },
      movedSource("HostName", "203.0.113.30", { before: entryFile, after: groupFile }),
      { ...movedSource("Port", "22", { before: entryFile, after: groupFile }), after: ["2222"] },
      movedSource("ServerAliveInterval", "30", { before: { path: "config", condition: "Host *" }, after: { path: "groups.sshc.conf", condition: "Match originalhost mirage" } }),
      movedSource("User", "ops", { before: entryFile, after: groupFile }),
    ]);
    expect(shownChanges()).toEqual([
      "Compression: unset → yes",
      "Port: 22 → 2222",
      "Same values, read from another place (HostName, User): config → connections/work/config.conf",
      "Same values, read from another place (ServerAliveInterval): config → groups.sshc.conf",
    ]);
  });

  it("同じファイルの別のブロックから読むようになると、前後をブロックの条件で見分けられる", () => {
    renderChanges([movedSource("ServerAliveInterval", "30", { before: { path: "config", condition: "Host *" }, after: entryFile })]);
    expect(shownChanges()).toEqual(["Same values, read from another place (ServerAliveInterval): config (Host *) → config (Host mirage)"]);
  });

  it("最終的な設定値に変化の無い接続先は、見出しも出さない", () => {
    renderChanges([]);
    expect(screen.queryByRole("heading", { name: "Resolved settings for mirage" })).not.toBeInTheDocument();
  });
});
