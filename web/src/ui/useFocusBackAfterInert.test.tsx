import { render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useFocusBackAfterInert } from "./useFocusBackAfterInert";

function Shell({ inert, keyboardOnScreen = false, reopenKeyboard = false }: { inert: boolean; keyboardOnScreen?: boolean; reopenKeyboard?: boolean }) {
  const container = useRef<HTMLDivElement>(null);
  useFocusBackAfterInert(container, inert, { keyboardOnScreen, reopenKeyboard });
  return (
    <>
      <div ref={container} inert={inert}>
        <textarea aria-label="Terminal input" />
        <button type="button">Inside</button>
      </div>
      <button type="button">Outside</button>
    </>
  );
}

// leaveApp は、アプリを裏へ回す。そのときキーボードが開いていたかを keyboardOpen で決める。
function leaveApp({ keyboardOpen }: { keyboardOpen: boolean }) {
  document.documentElement.dataset.keyboardOpen = String(keyboardOpen);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  vi.restoreAllMocks();
  delete document.documentElement.dataset.keyboardOpen;
}

afterEach(() => {
  vi.restoreAllMocks();
  delete document.documentElement.dataset.keyboardOpen;
});

describe("useFocusBackAfterInert", () => {
  it("gives the focus back to the field that had it once the container is no longer inert", () => {
    const view = render(<Shell inert={false} />);
    const input = screen.getByLabelText("Terminal input");
    input.focus();

    view.rerender(<Shell inert />);
    // A browser moves the focus off an element that becomes inert; jsdom does not, so the test does.
    input.blur();
    expect(document.body).toHaveFocus();
    view.rerender(<Shell inert={false} />);

    expect(input).toHaveFocus();
  });

  it("leaves the focus where the person put it while the container was inert", () => {
    const view = render(<Shell inert={false} />);
    screen.getByLabelText("Terminal input").focus();

    view.rerender(<Shell inert />);
    screen.getByRole("button", { name: "Outside" }).focus();
    view.rerender(<Shell inert={false} />);

    expect(screen.getByRole("button", { name: "Outside" })).toHaveFocus();
  });

  it("does not give a text field the focus back where focusing it raises the on-screen keyboard", () => {
    const view = render(<Shell inert={false} keyboardOnScreen />);
    const input = screen.getByLabelText("Terminal input");
    input.focus();

    view.rerender(<Shell inert keyboardOnScreen />);
    input.blur();
    view.rerender(<Shell inert={false} keyboardOnScreen />);

    expect(document.body).toHaveFocus();
  });

  it("still gives a button the focus back where text fields raise the on-screen keyboard", () => {
    const view = render(<Shell inert={false} keyboardOnScreen />);
    const inside = screen.getByRole("button", { name: "Inside" });
    inside.focus();

    view.rerender(<Shell inert keyboardOnScreen />);
    inside.blur();
    view.rerender(<Shell inert={false} keyboardOnScreen />);

    expect(inside).toHaveFocus();
  });

  it("gives a phone's text field the focus back, raising the keyboard, when the keyboard was open on leaving and the preset asks for it", () => {
    const view = render(<Shell inert={false} keyboardOnScreen reopenKeyboard />);
    const input = screen.getByLabelText("Terminal input");
    input.focus();

    leaveApp({ keyboardOpen: true });
    view.rerender(<Shell inert keyboardOnScreen reopenKeyboard />);
    input.blur();
    view.rerender(<Shell inert={false} keyboardOnScreen reopenKeyboard />);

    expect(input).toHaveFocus();
  });

  it("leaves a keyboard that was closed on leaving closed, even when the preset reopens it", () => {
    const view = render(<Shell inert={false} keyboardOnScreen reopenKeyboard />);
    const input = screen.getByLabelText("Terminal input");
    input.focus();

    leaveApp({ keyboardOpen: false });
    view.rerender(<Shell inert keyboardOnScreen reopenKeyboard />);
    input.blur();
    view.rerender(<Shell inert={false} keyboardOnScreen reopenKeyboard />);

    expect(document.body).toHaveFocus();
  });

  it("leaves the keyboard down on coming back by default, even when it was open on leaving", () => {
    const view = render(<Shell inert={false} keyboardOnScreen />);
    const input = screen.getByLabelText("Terminal input");
    input.focus();

    leaveApp({ keyboardOpen: true });
    view.rerender(<Shell inert keyboardOnScreen />);
    input.blur();
    view.rerender(<Shell inert={false} keyboardOnScreen />);

    expect(document.body).toHaveFocus();
  });
});
