import { createRef, useState } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Button, Card, Notice, Row } from "./surface";

describe("Row", () => {
  it("names its control through the label", () => {
    render(
      <Card>
        <Row label="HostName">
          <input defaultValue="bastion.eu.example.com" />
        </Row>
      </Card>,
    );

    expect(screen.getByLabelText("HostName")).toHaveValue("bastion.eu.example.com");
  });

  it("keeps a hint out of the accessible name", () => {
    render(
      <Card>
        <Row label="Port" hint="OpenSSH defaults to 22 when this is unset.">
          <input defaultValue="22" />
        </Row>
      </Card>,
    );

    expect(screen.getByLabelText("Port")).toHaveValue("22");
    expect(screen.getByText("OpenSSH defaults to 22 when this is unset.")).toBeInTheDocument();
  });

  it("reads its hint as the control's description", () => {
    render(
      <Card>
        <Row label="Port" hint="OpenSSH defaults to 22 when this is unset.">
          <input defaultValue="22" />
        </Row>
      </Card>,
    );

    expect(screen.getByLabelText("Port")).toHaveAccessibleDescription("OpenSSH defaults to 22 when this is unset.");
  });
});

describe("Row's trailing action", () => {
  it("is a control of its own, not part of the field's label", async () => {
    const onRemove = vi.fn();
    const user = userEvent.setup();
    render(
      <Card>
        <Row label="Port" action={<button type="button" onClick={onRemove}>Remove</button>}>
          <input defaultValue="22" />
        </Row>
      </Card>,
    );

    const field = screen.getByLabelText("Port");
    await user.click(screen.getByRole("button", { name: "Remove" }));

    expect(onRemove).toHaveBeenCalledOnce();
    expect(field).not.toHaveFocus();
    expect(screen.getByLabelText("Port")).toHaveValue("22");
  });
});

describe("Row's warning", () => {
  it("is amber and announced, where a hint is neither", () => {
    render(
      <Card>
        <Row label="ProxyCommand" warning="This directive runs a program.">
          <input defaultValue="/usr/bin/nc %h %p" />
        </Row>
      </Card>,
    );

    expect(screen.getByRole("status")).toHaveTextContent("This directive runs a program.");
    expect(screen.getByLabelText("ProxyCommand")).toHaveValue("/usr/bin/nc %h %p");
  });
});

describe("Notice", () => {
  it("announces itself as a status", () => {
    render(<Notice>This save rewrites three lines.</Notice>);

    expect(screen.getByRole("status")).toHaveTextContent("This save rewrites three lines.");
  });

  it("announces a destructive one as an alert", () => {
    render(<Notice tone="danger">This cannot be undone.</Notice>);

    expect(screen.getByRole("alert")).toHaveTextContent("This cannot be undone.");
  });

  it("tells that something has just been done without interrupting", () => {
    render(<Notice tone="success">Saved.</Notice>);
    expect(screen.getByRole("status")).toHaveTextContent("Saved.");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("puts what happened first, and keeps the details folded until they are opened", async () => {
    const user = userEvent.setup();
    render(
      <Notice tone="danger" title="Could not sync." details={{ label: "More details", content: <code>sync_internal_failed</code> }}>
        The other machine did not answer.
      </Notice>,
    );

    const notice = screen.getByRole("alert");
    expect(within(notice).getByText("Could not sync.")).toBeVisible();
    expect(within(notice).getByText("The other machine did not answer.")).toBeVisible();
    expect(within(notice).getByText("sync_internal_failed")).not.toBeVisible();
    await user.click(within(notice).getByText("More details"));
    expect(within(notice).getByText("sync_internal_failed")).toBeVisible();
  });

  it("stays quiet when it is a warning placed with the page, and can be named by a dialog", () => {
    render(<Notice live={false} id="purge-warning">Purging cannot be undone.</Notice>);

    expect(screen.queryByRole("status")).toBeNull();
    expect(document.getElementById("purge-warning")).toHaveTextContent("Purging cannot be undone.");
  });

  it("makes its title a heading of its own section when it holds a list", () => {
    render(
      <Notice live={false} titleLevel={4} title="Commands this connection runs">
        <ul><li>ProxyCommand nc %h %p</li></ul>
      </Notice>,
    );

    expect(screen.getByRole("heading", { level: 4, name: "Commands this connection runs" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Commands this connection runs" })).toHaveTextContent("ProxyCommand nc %h %p");
  });

  it("can be hidden when it is given a way to hide", async () => {
    const user = userEvent.setup();
    const dismiss = vi.fn();
    render(<Notice tone="danger" onDismiss={dismiss}>Could not remove r100.</Notice>);

    await user.click(screen.getByRole("button", { name: "Hide this notice" }));

    expect(dismiss).toHaveBeenCalledOnce();
  });
});

describe("Button", () => {
  it("is a button of type button unless told otherwise", () => {
    render(<Button>Save</Button>);

    expect(screen.getByRole("button", { name: "Save" })).toHaveAttribute("type", "button");
  });

  it("passes through disabled", () => {
    render(<Button disabled>Save</Button>);

    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("forwards a ref for modal focus management", () => {
    const ref = createRef<HTMLButtonElement>();
    render(<Button ref={ref}>Cancel</Button>);

    expect(ref.current).toBe(screen.getByRole("button", { name: "Cancel" }));
  });
});

describe("Card", () => {
  it("supports semantic containers without rebuilding card classes", () => {
    render(<Card as="section" aria-label="Summary" tone="notice">Body</Card>);

    expect(screen.getByRole("region", { name: "Summary" })).toHaveClass("sshc-card", "bg-notice");
  });
});

describe("Button while it waits", () => {
  it("says what it waits for, and cannot be pressed again", async () => {
    const onClick = vi.fn();
    const onClickAround = vi.fn();
    render(<div onClick={onClickAround}><Button busy busyLabel="Saving…" onClick={onClick}>Save</Button></div>);
    const button = screen.getByRole("button", { name: "Saving…" });
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(button);
    button.focus();
    await userEvent.keyboard("{Enter} ");
    expect(onClick).not.toHaveBeenCalled();
    expect(onClickAround).not.toHaveBeenCalled();
  });

  // disabled のボタンはフォーカスを持てず、押したとたんにブラウザがフォーカスをページ全体へ移す。
  it.each([
    ["呼び手が disabled を渡さないとき", {}],
    ["呼び手が処理中に disabled も渡すとき", { disabled: true }],
  ])("処理を待つあいだも、押したボタンがフォーカスを保てる（%s）", (_when, held) => {
    render(<Button busy busyLabel="Saving…" {...held}>Save</Button>);
    const button = screen.getByRole("button", { name: "Saving…" });
    expect(button).not.toHaveAttribute("disabled");
    button.focus();
    expect(button).toHaveFocus();
  });

  it("フォームの送信を待つあいだにもう一度押しても Enter を押しても、2回目は送信しない", async () => {
    const onSubmit = vi.fn();
    function SavingForm() {
      const [saving, setSaving] = useState(false);
      return (
        <form onSubmit={(event) => { event.preventDefault(); onSubmit(); setSaving(true); }}>
          <input aria-label="Name" />
          <Button type="submit" busy={saving} busyLabel="Saving…">Save</Button>
        </form>
      );
    }
    const user = userEvent.setup();
    render(<SavingForm />);

    await user.click(screen.getByRole("button", { name: "Save" }));
    await user.click(screen.getByRole("button", { name: "Saving…" }));
    await user.type(screen.getByLabelText("Name"), "r100{Enter}");

    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it("keeps its label while it waits when it has no waiting wording", () => {
    render(<Button busy busyLabel={null}>Stop</Button>);
    expect(screen.getByRole("button", { name: "Stop" })).toHaveAttribute("aria-busy", "true");
  });

  it("says nothing about waiting when it is idle", () => {
    render(<Button busy={false} busyLabel="Saving…">Save</Button>);
    expect(screen.getByRole("button", { name: "Save" })).not.toHaveAttribute("aria-busy");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });
});
