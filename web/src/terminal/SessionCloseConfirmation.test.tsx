import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import { LanguageProvider } from "../i18n/context";
import { SessionCloseConfirmation } from "./SessionCloseConfirmation";

const session: TerminalSession = {
  id: "a", kind: "ssh", alias: "pelican", workspaceId: "default", title: "pelican", startedAt: "2026-12-23T09:00:00Z", state: "connected", problem: "",
};

function renamed(displayTitle: string): TerminalSession {
  return { ...session, presentation: { displayTitle, titleSource: "user", titlePinned: true } };
}

function headingOf(shown: TerminalSession, language: "en" | "ja" = "en"): string | null {
  render(
    <LanguageProvider initial={language}>
      <SessionCloseConfirmation session={shown} concern={null} onCancel={() => {}} onConfirm={() => {}} />
    </LanguageProvider>,
  );
  return screen.getByRole("heading").textContent;
}

describe("SessionCloseConfirmation", () => {
  it("名前が接続名と違うセッションでは、どの接続先のセッションかも言う", () => {
    expect(headingOf(renamed("bash ~"))).toBe("Close bash ~ on pelican?");
  });

  it("ローカルのシェルでは、このマシンのセッションだと言う", () => {
    const { alias: _alias, ...local } = session;
    expect(headingOf({ ...local, kind: "shell", title: "bash" })).toBe("Close bash on localhost?");
  });

  it("名前が接続名と同じセッションでは、同じ名前をくり返さない", () => {
    expect(headingOf(session)).toBe("Close pelican?");
  });

  it("日本語では、文の形の名前がどこまでか分かるように、名前をかぎかっこで囲む", () => {
    expect(headingOf(renamed("SFTPの並び順を直す"), "ja")).toBe("「SFTPの並び順を直す」（pelican）を閉じますか？");
  });
});
