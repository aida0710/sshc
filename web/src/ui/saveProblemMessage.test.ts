import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Problem } from "../api/client";
import { useTranslate } from "../i18n/context";
import { saveProblemMessage } from "./saveProblemMessage";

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

  it("asks to reload the screen when the engine gives no reason a person can correct", () => {
    expect(said({ code: "invalid_edit" })).toContain("Reload the screen");
    expect(said({ code: "invalid_request", reason: "added_later" })).toContain("Reload the screen");
  });

  it("says why a path cannot hold a configuration file, and falls back to the general refusal", () => {
    expect(said({ code: "path_not_editable", reason: "path_not_configuration" })).toContain("not an SSH configuration file");
    expect(said({ code: "path_not_editable" })).toContain("outside ~/.ssh or to symbolic links");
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
