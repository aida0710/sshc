import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import { SplitSessionPicker } from "./SplitSessionPicker";

function shellOn(alias: string): TerminalSession {
  return {
    id: alias, kind: "ssh", alias, workspaceId: "default", title: alias, startedAt: "2026-12-23T09:00:00Z", state: "connected", problem: "",
    presentation: { displayTitle: "bash ~", titleSource: "program", program: "bash", directory: "~", titlePinned: false },
  };
}

describe("SplitSessionPicker", () => {
  it("同じ名前のセッションが並んでも、名前の下の接続先で見分けて選べる", () => {
    const onSelect = vi.fn();
    render(<SplitSessionPicker sessions={[shellOn("mirage"), shellOn("dunlin")]} onSelect={onSelect} onClose={() => {}} />);

    const choices = screen.getAllByRole("button", { name: "bash ~" });
    expect(choices.map((choice) => choice.querySelector("[data-session-destination]")?.textContent)).toEqual(["mirage", "dunlin"]);
    expect(choices[1]).toHaveAccessibleDescription("dunlin");
    choices[1]?.click();
    expect(onSelect).toHaveBeenCalledWith("dunlin");
  });
});
