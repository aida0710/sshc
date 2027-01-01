import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ConversationToolCall } from "./conversationBlocks";
import { PermissionSubject } from "./PermissionSubject";

function renderSubject(name: string, more: Partial<ConversationToolCall>) {
  const call: ConversationToolCall = { name, summary: "", detail: "", detailKind: "plain", output: "", state: "pending", ...more };
  render(<PermissionSubject call={call} message="" screenSubject={null} />);
}

describe("PermissionSubject", () => {
  // コマンドの枠は中でスクロールするので、同じ枠の終わりにある指定は、長いコマンドでは見えない。
  it("いくつもの行のコマンドでは、動作を変える指定を、コマンドと別の枠に出す", () => {
    renderSubject("Bash", { summary: "cd /work/pelican", detail: "cd /work/pelican\nmake deploy\n\ndangerouslyDisableSandbox: true" });
    expect(screen.getByText("dangerouslyDisableSandbox: true")).toBeInTheDocument();
    expect(screen.getByText("cd /work/pelican make deploy")).toBeInTheDocument();
  });

  it("指定の無いコマンドは、空行があっても1つの枠に出す", () => {
    renderSubject("Bash", { summary: "cd /work/pelican", detail: "cd /work/pelican\n\nmake deploy" });
    expect(screen.getByText("cd /work/pelican make deploy")).toBeInTheDocument();
  });

  it("書く中身の終わりが指定と同じ形の行でも、中身から分けない", () => {
    renderSubject("Write", { summary: "/work/pelican/deploy.yaml", detail: "name: deploy\n\npath: /work/dunlin" });
    expect(screen.getByText("name: deploy path: /work/dunlin")).toBeInTheDocument();
  });
});
