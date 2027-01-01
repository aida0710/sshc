import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Problem } from "../api/client";
import { useTranslate } from "../i18n/context";
import { interpolate } from "../i18n/interpolate";
import { ja } from "../i18n/messages";
import { saveProblemMessage } from "./saveProblemMessage";

// 今の上限と違う値にして、文の上限が規則の定数から来ることを確かめられるようにする。
vi.mock("../rules/generated", async (importOriginal) => ({
  ...await importOriginal<typeof import("../rules/generated")>(),
  maxAliasLength: 40,
}));

const said = (problem: Partial<Problem> & { code: string }) => saveProblemMessage({ message: "", ...problem }, renderHook(useTranslate).result.current);

describe("saveProblemMessage", () => {
  it("names the key that keeps a group from moving", () => {
    expect(said({ code: "group_blocked", blockers: ["key_destination_occupied:keys/lab/id_work", "key_reference_unresolved:config:12"] }))
      .toMatch(/^The keys of the group cannot move, so nothing was written\. keys\/lab\/id_work already exists/);
  });

  it("says what to correct in an edit that was refused", () => {
    expect(said({ code: "invalid_edit", reason: "value_unquotable" })).toContain("Check for a line break or an unbalanced quote.");
    expect(said({ code: "invalid_request", reason: "group_name_invalid" })).toContain("Choose another name.");
  });

  it("接続名を使用できない理由に、規則で決めた文字数の上限を表示する", () => {
    const problem = { code: "invalid_edit", message: "", reason: "alias_invalid" };
    expect(said(problem)).toContain("up to 40 letters");
    expect(saveProblemMessage(problem, (key, values) => interpolate(ja[key], values))).toContain("40文字まで");
  });

  it("SFTPのAPIの固定のルートの名前を付けた保存が断られたら、別の名前にするよう表示する", () => {
    const problem = { code: "invalid_edit", message: "", reason: "alias_reserved" };
    expect(said(problem)).toContain("Enter a different name.");
    expect(saveProblemMessage(problem, (key, values) => interpolate(ja[key], values))).toContain("別の名前にしてください。");
  });

  it("asks to reload the screen when the engine gives no reason a person can correct", () => {
    expect(said({ code: "invalid_edit" })).toContain("Reload the screen");
    expect(said({ code: "invalid_request", reason: "added_later" })).toContain("Reload the screen");
  });

  it("says why a path cannot hold a configuration file, and falls back to the general refusal", () => {
    expect(said({ code: "path_not_editable", reason: "path_not_configuration" })).toContain("not an SSH configuration file");
    expect(said({ code: "path_not_editable" })).toContain("outside ~/.ssh or to symbolic links");
  });

  it("names the hand-written Include line that keeps a group from being saved", () => {
    expect(said({ code: "region_include_exists", path: "config", line: 12 })).toContain("line 12 of ~/.ssh/config");
  });

  it("says that the destination is not settled, and where to edit the file instead", () => {
    expect(said({ code: "alias_unresolvable" })).toContain("Match exec");
    expect(said({ code: "jump_depth_exceeded" })).toContain("edit the file in Config");
  });

  it("points at the field of a value the Basic tab explains under it", () => {
    expect(said({ code: "connection_hostname_invalid" })).toContain("See the reason shown with the field below.");
  });

  it("同じポートで待ち受けるもう1つの転送が、ファイルのどの行かを出す", () => {
    const refused = { code: "forward_port_repeated", detail: "8080" };
    expect(said({ ...refused, directive: "LocalForward", line: 12 })).toContain("line 12 of the configuration file (LocalForward) already listens on port 8080");
    expect(said(refused)).toContain("more than one forward would listen on port 8080");
  });
});
