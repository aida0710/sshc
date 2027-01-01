import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Activity, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { AnchoredMenu } from "./AnchoredMenu";
import { ModalShell } from "./ModalShell";
import { visibleModalDialogs } from "./visibleModalDialogs";

// SectionWith は、ほかの区画の後ろに隠せる区画（KeptSections）を表す。区画の要素で包むのは、React が Activity の直下に
// ある portal の中身は隠し、要素の中から出した portal の中身だけを残すためである。
function SectionWith({ shown, children }: { shown: boolean; children: ReactNode }) {
  return <Activity mode={shown ? "visible" : "hidden"}><section>{children}</section></Activity>;
}

describe("隠した区画で開いたままのもの", () => {
  it("ダイアログは区画と一緒に隠れ、戻ると Escape で閉じられる", async () => {
    const dismiss = vi.fn();
    const rename = (
      <ModalShell labelledBy="rename-heading" onDismiss={dismiss}>
        <h2 id="rename-heading">Rename</h2>
        <button type="button">Save</button>
      </ModalShell>
    );
    const { rerender } = render(<SectionWith shown>{rename}</SectionWith>);
    const dialog = screen.getByRole("dialog", { name: "Rename" });
    expect(dialog).toBeVisible();

    rerender(<SectionWith shown={false}>{rename}</SectionWith>);
    expect(dialog).not.toBeVisible();

    rerender(<SectionWith shown>{rename}</SectionWith>);
    expect(dialog).toBeVisible();
    expect(screen.getByRole("button", { name: "Save" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(dismiss).toHaveBeenCalledExactlyOnceWith("escape");
  });

  it("メニューは区画と一緒に隠れ、戻ると Escape で閉じられる", async () => {
    const close = vi.fn();
    const actions = (
      <AnchoredMenu label="Actions" width="regular" placement={{ point: { x: 10, y: 10 } }} onClose={close}>
        <button type="button" role="menuitem">Rename</button>
      </AnchoredMenu>
    );
    const { rerender } = render(<SectionWith shown>{actions}</SectionWith>);
    const menu = screen.getByRole("menu", { name: "Actions" });
    expect(menu).toBeVisible();

    rerender(<SectionWith shown={false}>{actions}</SectionWith>);
    expect(menu).not.toBeVisible();

    rerender(<SectionWith shown>{actions}</SectionWith>);
    expect(menu).toBeVisible();
    await userEvent.keyboard("{Escape}");
    expect(close).toHaveBeenCalledOnce();
  });
});

describe("隠した区画で、あとから開いたもの", () => {
  it("ダイアログは区画へ戻るまで出ず、戻ると Escape で閉じられる", async () => {
    const dismiss = vi.fn();
    const editor = (
      <ModalShell labelledBy="editor-heading" onDismiss={dismiss}>
        <h2 id="editor-heading">notes.txt</h2>
        <button type="button">Save</button>
      </ModalShell>
    );
    const { rerender } = render(<SectionWith shown>{null}</SectionWith>);
    rerender(<SectionWith shown={false}>{null}</SectionWith>);

    rerender(<SectionWith shown={false}>{editor}</SectionWith>);
    const dialog = await screen.findByRole("dialog", { name: "notes.txt", hidden: true });
    expect(dialog).not.toBeVisible();
    expect(visibleModalDialogs()).toEqual([]);

    rerender(<SectionWith shown>{editor}</SectionWith>);
    expect(dialog).toBeVisible();
    expect(screen.getByRole("button", { name: "Save" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(dismiss).toHaveBeenCalledExactlyOnceWith("escape");
  });

  it("メニューは区画へ戻るまで出ず、戻ると Escape で閉じられる", async () => {
    const close = vi.fn();
    const actions = (
      <AnchoredMenu label="Actions" width="regular" placement={{ point: { x: 10, y: 10 } }} onClose={close}>
        <button type="button" role="menuitem">Rename</button>
      </AnchoredMenu>
    );
    const { rerender } = render(<SectionWith shown>{null}</SectionWith>);
    rerender(<SectionWith shown={false}>{null}</SectionWith>);

    rerender(<SectionWith shown={false}>{actions}</SectionWith>);
    const rename = await screen.findByRole("menuitem", { name: "Rename", hidden: true });
    expect(rename).not.toBeVisible();

    rerender(<SectionWith shown>{actions}</SectionWith>);
    expect(rename).toBeVisible();
    await userEvent.keyboard("{Escape}");
    expect(close).toHaveBeenCalledOnce();
  });
});
