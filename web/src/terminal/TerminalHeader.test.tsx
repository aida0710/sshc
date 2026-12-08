import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import { TerminalHeader } from "./TerminalHeader";

const session: TerminalSession = {
  id: "r100", kind: "ssh", workspaceId: "default", alias: "r100", title: "r100", startedAt: "2026-12-08T09:00:00Z", state: "connected", problem: "",
};

function renderHeader({ mobile, onOpenOverview }: { mobile: boolean; onOpenOverview: (() => void) | undefined }) {
  return render(
    <TerminalHeader session={session} link={{ phase: "live" }} mobile={mobile} vpnProfile="" onOpenNavigation={undefined}
      onOpenOverview={onOpenOverview} headerDrag={undefined} programBackground={null}>
      {null}
    </TerminalHeader>,
  );
}

describe("TerminalHeader", () => {
  it("スマホの上のバーでは、名前を押すとセッションの全体表示を開く", () => {
    const onOpenOverview = vi.fn();
    renderHeader({ mobile: true, onOpenOverview });

    fireEvent.click(screen.getByRole("button", { name: "r100, show all sessions" }));

    expect(onOpenOverview).toHaveBeenCalledOnce();
  });

  it("全体表示を開けない所（PC、横向きのスマホ）では、名前はボタンにならない", () => {
    for (const mobile of [false, true]) {
      const { unmount } = renderHeader({ mobile, onOpenOverview: mobile ? undefined : vi.fn() });
      expect(screen.queryByRole("button", { name: /show all sessions/ })).toBeNull();
      // 名前は SessionTitle が段落の中に描く（印とフォルダを並べる span の中）。
      expect(screen.getByText("r100", { selector: "p > span > span" })).toBeVisible();
      unmount();
    }
  });
});
