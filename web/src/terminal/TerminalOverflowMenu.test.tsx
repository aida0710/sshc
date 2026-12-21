import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, type ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../i18n/context";
import { currentScreenInterface } from "../settings/presetInterface";
import { fakeSettingsServer } from "../testing/settingsServer";
import { TerminalOverflowMenu } from "./TerminalOverflowMenu";

const noTrigger = { current: null };

function renderMenu(onClose = () => undefined) {
  render(
    <LanguageProvider>
      <TerminalOverflowMenu triggerRef={noTrigger} osc52Enabled={false} onCopyContext={() => undefined} onCopyWithColors={() => undefined} onSaveScrollback={() => undefined} onReload={() => undefined} onToggleOsc52={() => undefined} onClose={onClose} />
    </LanguageProvider>,
  );
}

type PaneActions = NonNullable<ComponentProps<typeof TerminalOverflowMenu>["splitPane"]>;

// idlePane は、分割表示に並んだペインで、入れ替えるペインを選んでおらず、集中表示もしていないときの操作である。
const idlePane: PaneActions = { moving: null, focusMode: false, onMove: () => undefined, onFocusMode: () => undefined };

// renderPaneMenu は、分割表示に並んだペインの［…］を描く。
function renderPaneMenu(splitPane: PaneActions, onClose = () => undefined) {
  return render(
    <LanguageProvider>
      <TerminalOverflowMenu triggerRef={noTrigger} osc52Enabled={false} splitPane={splitPane} onCopyContext={() => undefined} onCopyWithColors={() => undefined} onSaveScrollback={() => undefined} onReload={() => undefined} onToggleOsc52={() => undefined} onClose={onClose} />
    </LanguageProvider>,
  );
}

beforeEach(() => {
  fakeSettingsServer();
});

afterEach(() => {
  Reflect.deleteProperty(navigator, "wakeLock");
  vi.restoreAllMocks();
});

describe("TerminalOverflowMenu", () => {
  it("groups secondary terminal actions and closes after invoking one", async () => {
    const copy = vi.fn();
    const close = vi.fn();
    render(
      <LanguageProvider>
        <TerminalOverflowMenu triggerRef={noTrigger} osc52Enabled={false} onQuickCommands={() => undefined} onCopyContext={copy} onCopyWithColors={() => undefined} onSaveScrollback={() => undefined} onReload={() => undefined} onToggleOsc52={() => undefined} onClose={close} />
      </LanguageProvider>,
    );

    expect(screen.getByRole("menuitemcheckbox", { name: /OSC 52/ })).toHaveAttribute("aria-checked", "false");
    // Each setting sits under how far it reaches: OSC 52 is one value everywhere, touch belongs to the preset.
    expect(within(screen.getByRole("group", { name: "All machines" })).getByRole("menuitemcheckbox", { name: /OSC 52/ })).toBeVisible();
    expect(within(screen.getByRole("group", { name: "Preset: Standard" })).getByRole("menuitemcheckbox", { name: /Detect touch automatically/ })).toBeVisible();
    await userEvent.click(screen.getByRole("menuitem", { name: "Copy recent terminal context" }));
    expect(copy).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  });

  it("takes the terminal out of its split when offered, and offers it only then", async () => {
    const remove = vi.fn();
    const close = vi.fn();
    const { unmount } = render(
      <LanguageProvider>
        <TerminalOverflowMenu triggerRef={noTrigger} osc52Enabled={false} onRemoveFromSplit={remove} onCopyContext={() => undefined} onCopyWithColors={() => undefined} onSaveScrollback={() => undefined} onReload={() => undefined} onToggleOsc52={() => undefined} onClose={close} />
      </LanguageProvider>,
    );
    await userEvent.click(screen.getByRole("menuitem", { name: "Remove from split view" }));
    expect(remove).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    unmount();

    renderMenu();
    expect(screen.queryByRole("menuitem", { name: "Remove from split view" })).not.toBeInTheDocument();
  });

  it("offers moving and focusing the pane only to a pane of a split view, and closes after either", async () => {
    const move = vi.fn();
    const focus = vi.fn();
    const close = vi.fn();
    const { unmount } = renderPaneMenu({ ...idlePane, onMove: move, onFocusMode: focus }, close);
    await userEvent.click(screen.getByRole("menuitem", { name: "Move pane" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Focus pane" }));
    expect(move).toHaveBeenCalledOnce();
    expect(focus).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledTimes(2);
    unmount();

    renderMenu();
    expect(screen.queryByRole("menuitem", { name: "Move pane" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Focus pane" })).toBeNull();
  });

  it("names the move by which pane was chosen to swap", () => {
    const { unmount } = renderPaneMenu({ ...idlePane, moving: "this" });
    expect(screen.getByRole("menuitem", { name: "Cancel move" })).toBeVisible();
    unmount();

    renderPaneMenu({ ...idlePane, moving: "other" });
    expect(screen.getByRole("menuitem", { name: "Swap with this pane" })).toBeVisible();
  });

  it("offers ending focus, and no move, while the pane is focused", () => {
    renderPaneMenu({ ...idlePane, focusMode: true });
    expect(screen.getByRole("menuitem", { name: "Exit focus" })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Move pane" })).toBeNull();
  });

  it("saves the scrollback to a file from the menu", async () => {
    const save = vi.fn();
    render(
      <LanguageProvider>
        <TerminalOverflowMenu triggerRef={noTrigger} osc52Enabled={false} onCopyContext={() => undefined} onCopyWithColors={() => undefined} onSaveScrollback={save} onReload={() => undefined} onToggleOsc52={() => undefined} onClose={() => undefined} />
      </LanguageProvider>,
    );

    await userEvent.click(screen.getByRole("menuitem", { name: "Save scrollback to a file" }));

    expect(save).toHaveBeenCalledOnce();
  });

  it("copies the selection with its colors from the menu", async () => {
    const copy = vi.fn();
    render(
      <LanguageProvider>
        <TerminalOverflowMenu triggerRef={noTrigger} osc52Enabled={false} onCopyContext={() => undefined} onCopyWithColors={copy} onSaveScrollback={() => undefined} onReload={() => undefined} onToggleOsc52={() => undefined} onClose={() => undefined} />
      </LanguageProvider>,
    );

    await userEvent.click(screen.getByRole("menuitem", { name: "Copy with colors" }));

    expect(copy).toHaveBeenCalledOnce();
  });

  it("treats its trigger as part of the layer and restores focus on Escape", async () => {
    const close = vi.fn();
    function Fixture() {
      const trigger = useRef<HTMLButtonElement>(null);
      return (
        <LanguageProvider>
          <button ref={trigger} type="button">More</button>
          <TerminalOverflowMenu
            triggerRef={trigger}
            osc52Enabled={false}
            onQuickCommands={() => undefined}
            onCopyContext={() => undefined} onCopyWithColors={() => undefined} onSaveScrollback={() => undefined} onReload={() => undefined}
            onToggleOsc52={() => undefined}
            onClose={close}
          />
        </LanguageProvider>
      );
    }
    render(<Fixture />);
    const trigger = screen.getByRole("button", { name: "More" });

    await userEvent.click(trigger);
    expect(close).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");

    expect(close).toHaveBeenCalledOnce();
    expect(trigger).toHaveFocus();
  });

  it("keeps the screen on for every terminal from the checkbox", async () => {
    Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request: vi.fn() } });
    const close = vi.fn();
    renderMenu(close);

    const item = screen.getByRole("menuitemcheckbox", { name: "Keep screen on" });
    expect(item).toHaveAttribute("aria-checked", "false");
    await userEvent.click(item);

    expect(currentScreenInterface().keepScreenAwake).toBe(true);
    expect(close).toHaveBeenCalledOnce();
  });

  it("does not offer to keep the screen on where the browser cannot", () => {
    renderMenu();

    expect(screen.queryByRole("menuitemcheckbox", { name: "Keep screen on" })).toBeNull();
  });

  it("fixes touch or mouse for every terminal once detection is turned off", async () => {
    const close = vi.fn();
    renderMenu(close);
    const detect = screen.getByRole("menuitemcheckbox", { name: "Detect touch automatically" });
    expect(detect).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByRole("menuitemradio")).toBeNull();

    await userEvent.click(detect);
    // The menu stays open so that the fixed input can be picked; jsdom has no touch screen, so mouse is kept.
    expect(close).not.toHaveBeenCalled();
    expect(currentScreenInterface().touchMode).toBe("mouse");
    expect(screen.getByRole("menuitemradio", { name: "Use by mouse" })).toHaveAttribute("aria-checked", "true");

    await userEvent.click(screen.getByRole("menuitemradio", { name: "Use by touch" }));
    expect(currentScreenInterface().touchMode).toBe("touch");
    expect(close).toHaveBeenCalledOnce();
  });
});
