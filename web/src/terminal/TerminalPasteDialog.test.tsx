import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TerminalPasteDialog } from "./TerminalPasteDialog";

function open(text: string) {
  const onPaste = vi.fn();
  const onCancel = vi.fn();
  render(<TerminalPasteDialog target="test" text={text} onPaste={onPaste} onCancel={onCancel} />);
  return { onPaste, onCancel, editor: screen.getByRole("textbox", { name: "Edit paste" }) };
}

describe("TerminalPasteDialog", () => {
  it("reviews edited content without sending it and removes only the final edited newline", async () => {
    const { editor, onPaste } = open("echo original\n");
    const preview = screen.getByText("Paste preview with control characters made visible");
    expect(preview.closest("details")).not.toHaveAttribute("open");
    fireEvent.change(editor, { target: { value: "echo edited\necho second\n\n" } });
    expect(onPaste).not.toHaveBeenCalled();
    await userEvent.click(preview);
    expect(screen.getByLabelText("Paste preview with control characters made visible")).toHaveTextContent("echo edited");
    await userEvent.click(screen.getByRole("button", { name: "Paste without final Enter" }));
    expect(onPaste).toHaveBeenCalledExactlyOnceWith("echo edited\necho second\n");
  });

  it("updates warnings and final Enter controls as the text changes", async () => {
    const { editor, onPaste } = open("echo original\n");
    fireEvent.change(editor, { target: { value: "echo edited" } });
    expect(screen.queryByRole("button", { name: "Paste without final Enter" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Paste" }));
    expect(onPaste).toHaveBeenCalledExactlyOnceWith("echo edited");
  });

  it("preserves untouched carriage returns and control characters", async () => {
    const original = "first\r\nsecond\r\u001b";
    const { onPaste } = open(original);
    await userEvent.click(screen.getByText("Paste preview with control characters made visible"));
    expect(screen.getByLabelText("Paste preview with control characters made visible")).toHaveTextContent("\\x1b");
    await userEvent.click(screen.getByRole("button", { name: "Paste" }));
    expect(onPaste).toHaveBeenCalledExactlyOnceWith(original);
  });

  it("双方向制御文字を含む貼り付けは、その警告を出し、見本を開いてその文字を見える形で出す", () => {
    open("echo mirage \u2067; echo pelican #\u2069");
    expect(screen.getByText(/Bidirectional control characters/u)).toBeInTheDocument();
    const preview = screen.getByLabelText("Paste preview with control characters made visible");
    expect(preview.closest("details")).toHaveAttribute("open");
    expect(preview).toHaveTextContent("echo mirage \\u{2067}; echo pelican #\\u{2069}");
  });

  it("edits the complete text even when the escaped preview is truncated", async () => {
    const { editor, onPaste, onCancel } = open("x".repeat(5000) + "\n");
    expect(editor).toHaveValue("x".repeat(5000) + "\n");
    fireEvent.change(editor, { target: { value: "replaced\n" } });
    await userEvent.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalled();
    expect(onPaste).not.toHaveBeenCalled();
  });
});
