import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import { TerminalHeader } from "./TerminalHeader";

const session: TerminalSession = {
  id: "r100", kind: "ssh", workspaceId: "default", alias: "r100", title: "r100", startedAt: "2026-12-08T09:00:00Z", state: "connected", problem: "",
};

function renderHeader({ mobile, onOpenOverview, shown = session }: { mobile: boolean; onOpenOverview: (() => void) | undefined; shown?: TerminalSession }) {
  return render(
    <TerminalHeader session={shown} link={{ phase: "live" }} mobile={mobile} vpnProfile="" onOpenNavigation={undefined}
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

  it("接続を待つあいだは名前をくり返さずに接続の段階を言い、スマホでは接続先の代わりに出す", () => {
    const connecting: TerminalSession = {
      ...session, state: "connecting", presentation: { displayTitle: "r100", titleSource: "connection", titlePinned: false },
      progress: { phase: "host_key", alias: "r100", hostName: "192.0.2.10", user: "deploy", hop: 1, hops: 1 },
    };
    const { unmount } = renderHeader({ mobile: true, onOpenOverview: undefined, shown: connecting });

    const underName = screen.getByText("checking the host key", { selector: "p span" });
    expect(underName.closest("p")).toHaveTextContent(/^checking the host key$/);

    // PCのヘッダーは、同じ行に名前があるので、段階の文でくり返さない。
    unmount();
    renderHeader({ mobile: false, onOpenOverview: undefined, shown: connecting });
    expect(screen.getByRole("status")).toHaveTextContent(/^checking the host key$/);
  });
});
