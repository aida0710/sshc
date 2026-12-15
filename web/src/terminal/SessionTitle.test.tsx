import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import { SessionTitle } from "./SessionTitle";
import { terminalDisplayTitle } from "./terminalPresentation";

const base: TerminalSession = {
  id: "a", kind: "ssh", workspaceId: "default", alias: "pelican", title: "claude ~/code/storefront",
  startedAt: "2026-12-08T09:00:00Z", state: "connected", problem: "",
};

function withPresentation(presentation: TerminalSession["presentation"]): TerminalSession {
  return { ...base, ...(presentation === undefined ? {} : { presentation }) };
}

const generated = withPresentation({
  displayTitle: "claude ~/code/storefront", titleSource: "program", titlePinned: false,
  program: "claude", directory: "~/code/storefront",
});

describe("SessionTitle", () => {
  it("名前を作ったときは、プログラムの書き方の名前のあとにフォルダを淡く出す", () => {
    render(<SessionTitle session={generated} textClassName="text-ink" />);
    const folder = screen.getByText("~/code/storefront");
    expect(folder).toHaveClass("text-ink-faint");
    expect(folder.parentElement).toHaveTextContent("Claude Code ~/code/storefront");
    expect(terminalDisplayTitle(generated)).toBe("Claude Code ~/code/storefront");
  });

  it("プログラムが付けた名前は、そのまま出し、前にそのプログラムの印を置く", () => {
    const session = withPresentation({ displayTitle: "✳ API認証の修正", titleSource: "terminal", titlePinned: false, program: "claude" });
    const { container } = render(<SessionTitle session={session} textClassName="text-ink" />);
    expect(screen.getByText("✳ API認証の修正")).toBeInTheDocument();
    expect(container.querySelector("[data-program='claude']")).not.toBeNull();
  });

  it("接続名がそのまま名前のときだけ、見分けやすい名前の字体で出す", () => {
    const { rerender } = render(<SessionTitle session={withPresentation({ displayTitle: "pelican", titleSource: "connection", titlePinned: false })} textClassName="text-ink" />);
    expect(screen.getByText("pelican")).toHaveClass("font-name");
    rerender(<SessionTitle session={withPresentation({ displayTitle: "本番の確認", titleSource: "user", titlePinned: true })} textClassName="text-ink" />);
    expect(screen.getByText("本番の確認")).not.toHaveClass("font-name");
  });

  it("名前の由来がまだ分からないセッションは、名前が接続名と同じなら名前の字体で出す", () => {
    const { rerender } = render(<SessionTitle session={{ ...base, title: "pelican" }} textClassName="text-ink" />);
    expect(screen.getByText("pelican")).toHaveClass("font-name");
    rerender(<SessionTitle session={{ ...base, title: "vim" }} textClassName="text-ink" />);
    expect(screen.getByText("vim")).not.toHaveClass("font-name");
  });

  it("前面のプログラムが分からないときは、印を置かない", () => {
    const session = withPresentation({ displayTitle: "pelican", titleSource: "connection", titlePinned: false });
    const { container } = render(<SessionTitle session={session} textClassName="text-ink" />);
    expect(screen.getByText("pelican")).toBeInTheDocument();
    expect(container.querySelector("[data-program]")).toBeNull();
  });

  it("プログラムが替わったときだけ、新しい印を浮かべる", () => {
    const shell = withPresentation({ displayTitle: "bash ~/src", titleSource: "program", titlePinned: false, program: "bash", directory: "~/src" });
    const { container, rerender } = render(<SessionTitle session={shell} textClassName="text-ink" />);
    expect(container.querySelector("[data-program='bash']")).not.toHaveAttribute("data-changed");
    const vim = withPresentation({ displayTitle: "vim ~/src", titleSource: "program", titlePinned: false, program: "vim", directory: "~/src" });
    rerender(<SessionTitle session={vim} textClassName="text-ink" />);
    expect(container.querySelector("[data-program='vim']")).toHaveAttribute("data-changed");
  });

  it("別のセッションに切り替えただけでは、印を浮かべない", () => {
    const shell = withPresentation({ displayTitle: "bash ~/src", titleSource: "program", titlePinned: false, program: "bash", directory: "~/src" });
    const { container, rerender } = render(<SessionTitle session={shell} textClassName="text-ink" />);
    const other = { ...withPresentation({ displayTitle: "vim ~/src", titleSource: "program", titlePinned: false, program: "vim", directory: "~/src" }), id: "b" };
    rerender(<SessionTitle session={other} textClassName="text-ink" />);
    expect(container.querySelector("[data-program='vim']")).not.toHaveAttribute("data-changed");
  });
});
