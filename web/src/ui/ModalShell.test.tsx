import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FloatNotice } from "./FloatNotice";
import { FloatNoticeAction } from "./FloatNoticeAction";
import { FloatNoticeLayer } from "./FloatNoticeLayer";
import { ModalShell } from "./ModalShell";
import { ToastProvider } from "./ToastProvider";

// screenLaidOutAsPhone answers every media query the way a phone answers mobileViewportQuery.
function screenLaidOutAsPhone() {
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({ matches: true, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ModalShell", () => {
  it("portals a modal, traps focus, and dismisses it with Escape", async () => {
    const dismiss = vi.fn();
    render(
      <div data-testid="clipper">
        <ModalShell labelledBy="modal-heading" onDismiss={dismiss}>
          <h2 id="modal-heading">Shared modal</h2>
          <button type="button">First</button>
          <button type="button">Last</button>
        </ModalShell>
      </div>,
    );

    const dialog = screen.getByRole("dialog", { name: "Shared modal" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(screen.getByTestId("clipper").contains(dialog)).toBe(false);
    expect(screen.getByRole("button", { name: "First" })).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(screen.getByRole("button", { name: "Last" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(dismiss).toHaveBeenCalledWith("escape");
  });
});

it("skips collapsed and hidden controls when choosing and trapping focus", async () => {
  render(<ModalShell labelledBy="hidden-controls-heading" onDismiss={vi.fn()}>
    <h2 id="hidden-controls-heading">Hidden controls</h2>
    <div hidden><button>Hidden first</button></div>
    <button>Visible first</button>
    <button>Visible last</button>
    <div style={{ display: "none" }}><button>Hidden last</button></div>
  </ModalShell>);
  expect(screen.getByRole("button", { name: "Visible first" })).toHaveFocus();
  await userEvent.tab({ shift: true });
  expect(screen.getByRole("button", { name: "Visible last" })).toHaveFocus();
  await userEvent.tab();
  expect(screen.getByRole("button", { name: "Visible first" })).toHaveFocus();
});

describe("折りたたみのある ModalShell", () => {
  // tabLeftToBrowser は、要素で Tab（backwards なら Shift+Tab）を押したとき、移る先をブラウザに任せるかを返す。
  // user-event の Tab は見出しを飛ばすので、キーを直接送って確かめる。
  function tabLeftToBrowser(element: HTMLElement, { backwards = false } = {}) {
    element.focus();
    expect(element).toHaveFocus();
    return fireEvent.keyDown(element, { key: "Tab", shiftKey: backwards });
  }

  it("見出しから、前後の部品へ Tab で進める", () => {
    render(<ModalShell labelledBy="paste-heading" onDismiss={vi.fn()}>
      <h2 id="paste-heading">Paste</h2>
      <textarea aria-label="Contents" />
      <details><summary>Preview</summary><button>Inside</button></details>
      <button>Send</button>
    </ModalShell>);
    const summary = screen.getByText("Preview");
    expect(tabLeftToBrowser(summary)).toBe(true);
    expect(tabLeftToBrowser(summary, { backwards: true })).toBe(true);
  });

  it("見出しが最初にあっても、開いたときのフォーカスはボタンに入り、最後のボタンから Tab で見出しへ回る", async () => {
    render(<ModalShell labelledBy="reveal-heading" onDismiss={vi.fn()}>
      <h2 id="reveal-heading">Reveal</h2>
      <details><summary>Details</summary>More about it</details>
      <button>Close</button>
    </ModalShell>);
    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByText("Details")).toHaveFocus();
  });

  it("閉じた折りたたみが最後にあれば、その見出しから最初の部品へ回る", () => {
    render(<ModalShell labelledBy="properties-heading" onDismiss={vi.fn()}>
      <h2 id="properties-heading">Properties</h2>
      <button>Close</button>
      <details><summary>Details</summary><button>Inside</button></details>
    </ModalShell>);
    expect(tabLeftToBrowser(screen.getByText("Details"))).toBe(false);
    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
  });

  it("スクロールできる枠にフォーカスがあっても、後ろのボタンへ Tab で進める", () => {
    // ブラウザは、あふれた枠に tabindex なしでもフォーカスを入れる。jsdom は入れないので、-1 を付けて真似る。
    render(<ModalShell labelledBy="preview-heading" onDismiss={vi.fn()}>
      <h2 id="preview-heading">Preview</h2>
      <button>First</button>
      <pre tabIndex={-1} data-testid="preview">text</pre>
      <button>Last</button>
    </ModalShell>);
    expect(tabLeftToBrowser(screen.getByTestId("preview"))).toBe(true);
  });
});

function DialogWithField({ asInitialFocus }: { asInitialFocus: boolean }) {
  const field = useRef<HTMLInputElement>(null);
  return <ModalShell labelledBy="field-heading" onDismiss={vi.fn()} {...(asInitialFocus ? { initialFocusRef: field } : {})}>
    <h2 id="field-heading">Field</h2>
    <input ref={field} aria-label="Value" />
    <button>Save</button>
  </ModalShell>;
}

it.each([
  ["it is the first thing in the dialog", false],
  ["the dialog asks for it", true],
])("focuses a text field on a PC when %s", (_reason, asInitialFocus) => {
  render(<DialogWithField asInitialFocus={asInitialFocus} />);
  expect(screen.getByRole("textbox", { name: "Value" })).toHaveFocus();
});

it.each([
  ["it is the first thing in the dialog", false],
  ["the dialog asks for it", true],
])("focuses the panel on a phone when %s, so the keyboard stays down", (_reason, asInitialFocus) => {
  screenLaidOutAsPhone();
  render(<DialogWithField asInitialFocus={asInitialFocus} />);
  expect(screen.getByRole("dialog", { name: "Field" })).toHaveFocus();
});

it("takes the focus back from outside to the panel on a phone, not to its text field", () => {
  screenLaidOutAsPhone();
  render(<><button>Outside</button><DialogWithField asInitialFocus /></>);
  screen.getByRole("button", { name: "Outside", hidden: true }).focus();
  expect(screen.getByRole("dialog", { name: "Field" })).toHaveFocus();
});

// F2 stands for what opens a dialog from a text field, such as sending several lines from the phone's text box.
function DialogOpenedFromField() {
  const [open, setOpen] = useState(false);
  return <>
    <input aria-label="Composer" onKeyDown={(event) => { if (event.key === "F2") setOpen(true); }} />
    {open ? <ModalShell labelledBy="closing-heading" onDismiss={() => setOpen(false)}>
      <h2 id="closing-heading">Closing</h2>
      <button onClick={() => setOpen(false)}>Close</button>
    </ModalShell> : null}
  </>;
}

async function openAndCloseDialogFromField() {
  screen.getByRole("textbox", { name: "Composer" }).focus();
  await userEvent.keyboard("{F2}");
  await userEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("dialog")).toBeNull();
}

it("gives the focus back to the text field it was opened from on a PC", async () => {
  render(<DialogOpenedFromField />);
  await openAndCloseDialogFromField();
  await vi.waitFor(() => expect(screen.getByRole("textbox", { name: "Composer" })).toHaveFocus());
});

it("leaves the keyboard down when a dialog opened from a text field closes on a phone", async () => {
  screenLaidOutAsPhone();
  render(<DialogOpenedFromField />);
  await openAndCloseDialogFromField();
  // The focus goes back in a microtask, which has run by the time this await returns.
  await Promise.resolve();
  expect(screen.getByRole("textbox", { name: "Composer" })).not.toHaveFocus();
});

describe("外を押すと閉じる ModalShell", () => {
  function openModal() {
    const dismiss = vi.fn();
    render(<ModalShell labelledBy="outside-heading" onDismiss={dismiss} closeOnOutside>
      <h2 id="outside-heading">Outside</h2>
      <button type="button">Save</button>
    </ModalShell>);
    const panel = screen.getByRole("dialog", { name: "Outside" });
    return { dismiss, panel, backdrop: panel.parentElement! };
  }

  it("外で押して離したときに閉じ、押しただけでは閉じない", () => {
    const { dismiss, backdrop } = openModal();
    fireEvent.pointerDown(backdrop);
    expect(dismiss).not.toHaveBeenCalled();
    fireEvent.click(backdrop);
    expect(dismiss).toHaveBeenCalledExactlyOnceWith("outside");
  });

  it("知らせのボタンを押すと、ダイアログを開いたまま、ボタンの操作をする", async () => {
    const dismiss = vi.fn();
    const undo = vi.fn();
    render(<ToastProvider>
      <FloatNoticeLayer>
        <FloatNotice visibleMs={null} onDismiss={vi.fn()} actions={<FloatNoticeAction onClick={undo}>Undo</FloatNoticeAction>}>Closed pelican</FloatNotice>
      </FloatNoticeLayer>
      <ModalShell labelledBy="search-heading" onDismiss={dismiss} closeOnOutside>
        <h2 id="search-heading">Search</h2>
        <button type="button">Open</button>
      </ModalShell>
    </ToastProvider>);
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(undo).toHaveBeenCalledOnce();
    expect(dismiss).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Open" })).toHaveFocus();
  });

  it("中で押し始めて外で離しても閉じない", () => {
    const { dismiss, panel, backdrop } = openModal();
    fireEvent.pointerDown(panel);
    fireEvent.click(backdrop);
    expect(dismiss).not.toHaveBeenCalled();
  });

  it("閉じるために外を押したクリックを、ダイアログを描いた部品の親へ届けない", async () => {
    const chooseRow = vi.fn();
    const dismiss = vi.fn();
    render(<div onClick={chooseRow}>
      <ModalShell labelledBy="row-heading" onDismiss={dismiss} closeOnOutside><h2 id="row-heading">Row</h2></ModalShell>
    </div>);
    await userEvent.click(screen.getByRole("dialog", { name: "Row" }).parentElement!);
    expect(dismiss).toHaveBeenCalledExactlyOnceWith("outside");
    expect(chooseRow).not.toHaveBeenCalled();
  });
});
