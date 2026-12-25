import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resetMouseDesktopForTests, showPhoneLayout } from "../testing/mouseDesktop";
import { ActionMenu } from "./ActionMenu";
import { MenuItem } from "./MenuItems";
import { MenuPanel } from "./MenuPanel";
import { ModalShell } from "./ModalShell";

function MenuWithButton({ sheetFooter }: { sheetFooter?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={button} type="button" onClick={() => setOpen(true)}>Actions for nas</button>
      {open ? (
        <MenuPanel label="Actions for nas" anchorRef={button} sheetFooter={sheetFooter} onClose={() => setOpen(false)}>
          <MenuItem onSelect={vi.fn()}>Connect</MenuItem>
          <MenuItem onSelect={vi.fn()}>Rename</MenuItem>
        </MenuPanel>
      ) : null}
    </>
  );
}

// ModalWithMenu は、モーダルの中の「…」から、別のダイアログを開く画面である（SFTP のプレビューの「…」など）。
function ModalWithMenu({ onCloseModal }: { onCloseModal: () => void }) {
  const [renaming, setRenaming] = useState(false);
  return (
    <ModalShell labelledBy="preview-heading" onDismiss={onCloseModal}>
      <h2 id="preview-heading">Preview</h2>
      <ActionMenu label="Actions for nas" items={[{ label: "Rename", onSelect: () => setRenaming(true) }]} triggerSize="toolbar" />
      {renaming ? (
        <ModalShell labelledBy="rename-heading" onDismiss={() => setRenaming(false)}>
          <h2 id="rename-heading">Rename nas</h2>
          <button type="button">Save</button>
        </ModalShell>
      ) : null}
    </ModalShell>
  );
}

const openMenu = () => userEvent.click(screen.getByRole("button", { name: "Actions for nas" }));

afterEach(() => resetMouseDesktopForTests());

describe("PC の組み方の MenuPanel", () => {
  it("見出しも［閉じる］も付けず、メニューだけを開く", async () => {
    render(<MenuWithButton sheetFooter="2 KB free" />);
    await openMenu();

    expect(screen.getByRole("menu", { name: "Actions for nas" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Close" })).not.toBeInTheDocument();
    expect(screen.queryByText("2 KB free")).not.toBeInTheDocument();
  });

  it("Tab で項目から離れると閉じる", async () => {
    render(<MenuWithButton />);
    await openMenu();
    await userEvent.tab();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});

describe("スマホの組み方の MenuPanel", () => {
  it("メニューの名前と［閉じる］と補足のあるシートを、画面の下から開く", async () => {
    showPhoneLayout();
    render(<MenuWithButton sheetFooter="2 KB free" />);
    await openMenu();

    const sheet = screen.getByRole("dialog", { name: "Actions for nas" });
    expect(sheet.closest('[data-modal-placement="sheet"]')).not.toBeNull();
    expect(within(sheet).getByRole("heading", { name: "Actions for nas" })).toBeVisible();
    expect(within(within(sheet).getByRole("menu", { name: "Actions for nas" })).getAllByRole("menuitem")).toHaveLength(2);
    expect(within(sheet).getByText("2 KB free")).toBeVisible();

    await userEvent.click(within(sheet).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Actions for nas" })).toHaveFocus();
  });

  it("矢印キーで項目を移り、Tab では閉じずに［閉じる］へ移る", async () => {
    showPhoneLayout();
    render(<MenuWithButton />);
    await openMenu();

    expect(screen.getByRole("menuitem", { name: "Connect" })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("menuitem", { name: "Rename" })).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
  });

  it("Escape と Android の「戻る」で閉じ、開いたボタンへフォーカスを戻す", async () => {
    showPhoneLayout();
    render(<MenuWithButton />);
    const button = screen.getByRole("button", { name: "Actions for nas" });

    await openMenu();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(button).toHaveFocus();

    await openMenu();
    await act(async () => { window.dispatchEvent(new Event("sshc-android-back", { cancelable: true })); });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  it("モーダルの中のメニューで選んだ項目がダイアログを開いても、元のモーダルは開いたままになる", async () => {
    showPhoneLayout();
    const onCloseModal = vi.fn();
    render(<ModalWithMenu onCloseModal={onCloseModal} />);
    await openMenu();
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename" }));

    expect(screen.getByRole("dialog", { name: "Rename nas" })).toBeInTheDocument();
    expect(onCloseModal).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Rename nas" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Actions for nas" })).toHaveFocus();
  });
});
