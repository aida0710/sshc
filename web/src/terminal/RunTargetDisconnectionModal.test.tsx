import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ModalShell } from "../ui/ModalShell";
import { RunTargetDisconnectionModal } from "./RunTargetDisconnectionModal";

function Disconnection({ onDismiss }: { onDismiss: () => void }) {
  return (
    <RunTargetDisconnectionModal headingId="disconnected" onDismiss={onDismiss}>
      <h2 id="disconnected">r100に接続できませんでした</h2>
    </RunTargetDisconnectionModal>
  );
}

describe("RunTargetDisconnectionModal", () => {
  it("［×］とEscのどちらでも閉じる", async () => {
    const dismiss = vi.fn();
    render(<Disconnection onDismiss={dismiss} />);
    await userEvent.click(screen.getByRole("button"));
    expect(dismiss).toHaveBeenCalledTimes(1);
    await userEvent.keyboard("{Escape}");
    expect(dismiss).toHaveBeenCalledTimes(2);
  });

  it("ほかのダイアログを開いているあいだに切れても、そのダイアログを閉じず、フォーカスも取らない", () => {
    const closeRename = vi.fn();
    const rename = (
      <ModalShell labelledBy="rename" onDismiss={closeRename}>
        <h2 id="rename">名前を変更</h2>
        <input aria-label="名前" />
      </ModalShell>
    );
    const { rerender } = render(<>{rename}</>);
    const name = screen.getByRole("textbox", { name: "名前" });
    expect(name).toHaveFocus();
    rerender(<>{rename}<Disconnection onDismiss={() => undefined} /></>);
    expect(screen.getByRole("dialog", { name: "r100に接続できませんでした" })).toBeInTheDocument();
    expect(closeRename).not.toHaveBeenCalled();
    expect(name).toHaveFocus();
  });
});
