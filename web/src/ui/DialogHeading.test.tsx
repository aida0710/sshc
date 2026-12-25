import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DialogHeading } from "./DialogHeading";
import { ModalShell } from "./ModalShell";

describe("DialogHeading", () => {
  it("names the dialog it heads", () => {
    render(
      <ModalShell labelledBy="heading" onDismiss={() => undefined}>
        <DialogHeading id="heading" heading="Port forwarding" />
      </ModalShell>,
    );

    expect(screen.getByRole("dialog", { name: "Port forwarding" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Port forwarding" })).toBeInTheDocument();
  });

  it("has no × unless the dialog asks for one", () => {
    render(<DialogHeading id="heading" heading="Rename" />);

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("closes with the ×, after the actions of the heading", async () => {
    const onClose = vi.fn();
    render(<DialogHeading id="heading" heading="Groups" actions={<button type="button">New group</button>} close={{ onClose }} />);

    const buttons = within(screen.getByRole("banner")).getAllByRole("button");
    expect(buttons.map((button) => button.getAttribute("aria-label") ?? button.textContent)).toEqual(["New group", "Close"]);
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("does not close while the dialog waits", async () => {
    const onClose = vi.fn();
    render(<DialogHeading id="heading" heading="Port forwarding" close={{ onClose, disabled: true }} />);

    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).not.toHaveBeenCalled();
  });
});
