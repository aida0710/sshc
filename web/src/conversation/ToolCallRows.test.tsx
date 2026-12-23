import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { ConversationToolCall, IdentifiedToolCall } from "./conversationBlocks";
import { ToolCallRows } from "./ToolCallRows";

function identified(id: string, name: string, more: Partial<ConversationToolCall> = {}): IdentifiedToolCall {
  return { id, images: [], call: { name, summary: "", detail: "", detailKind: "plain", output: "", state: "finished", ...more } };
}

const notNew = () => false;
const edit = identified("e", "Edit", { summary: "/work/pelican/order.go", detail: "-a\n+b", detailKind: "diff", fileChange: { path: "/work/pelican/order.go", lines: { added: 12, removed: 3 } } });

describe("ToolCallRows", () => {
  it("書き換えたファイルは、増えた行と減った行の数を添えて1件ずつ出す", () => {
    render(<ToolCallRows calls={[identified("r", "Read", { summary: "order.go" }), identified("g", "Grep"), edit]} isNew={notNew} />);
    expect(screen.getByRole("button", { name: /^Edit/ })).toHaveTextContent("12 added, 3 removed");
    expect(screen.getByRole("button", { name: /^Ran 2 tools\s*Read, Grep$/ })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("order.go")).toBeNull();
  });

  it("失敗した呼び出しは、行数ではなく失敗したことを出す", () => {
    render(<ToolCallRows calls={[{ ...edit, call: { ...edit.call, state: "errored" } }]} isNew={notNew} />);
    const row = screen.getByRole("button", { name: /^Edit/ });
    expect(row).toHaveTextContent("Failed");
    expect(row).not.toHaveTextContent("12 added");
  });

  it("まとめた行を開くと呼び出しが並び、呼び出しを開くと結果が出る", async () => {
    render(<ToolCallRows calls={[identified("r", "Read", { output: "package order" }), identified("g", "Grep")]} isNew={notNew} />);
    await userEvent.click(screen.getByRole("button", { name: /^Ran 2 tools\s*Read, Grep$/ }));
    await userEvent.click(screen.getByRole("button", { name: "Read" }));
    expect(screen.getByText("package order")).toBeInTheDocument();
  });

  it("開いて見ていた呼び出しは、あとからほかの呼び出しとまとまっても開いたままになる", async () => {
    const read = identified("r", "Read", { output: "package order" });
    const { rerender } = render(<ToolCallRows calls={[read]} isNew={notNew} />);
    await userEvent.click(screen.getByRole("button", { name: "Read" }));
    rerender(<ToolCallRows calls={[read, identified("g", "Grep")]} isNew={notNew} />);
    expect(screen.getByRole("button", { name: /^Ran 2 tools\s*Read, Grep$/ })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "Read" })).toHaveAttribute("aria-expanded", "true");
  });

  it("開いて見せるものが無い呼び出しは、押せるボタンにしない", () => {
    render(<ToolCallRows calls={[identified("g", "Grep", { summary: "sortEntries" })]} isNew={notNew} />);
    expect(screen.getByText("sortEntries")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
