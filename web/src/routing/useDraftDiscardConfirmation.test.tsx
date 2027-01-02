import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import { captureNavigationBlocker } from "../testing/navigationBlocker";
import { DiscardDraftDialog } from "../ui/DiscardDraftDialog";
import type { BrowserLocation, NavigationBlocker } from "./useSectionRoute";
import { useDraftDiscardConfirmation } from "./useDraftDiscardConfirmation";

// DraftScreen は、下書きを1つ持つ画面である。空でない下書きを未保存とみなす。
function DraftScreen({
  onNavigationBlockerChange,
  onNavigateLocation,
  navigationKeepsDraft,
}: {
  onNavigationBlockerChange: (blocker: NavigationBlocker | null) => void;
  onNavigateLocation: (url: string) => void;
  navigationKeepsDraft?: (next: BrowserLocation) => boolean;
}) {
  const [draft, setDraft] = useState("");
  const confirmation = useDraftDiscardConfirmation({
    dirty: draft !== "",
    discard: () => setDraft(""),
    navigationKeepsDraft,
    onNavigationBlockerChange,
    onNavigateLocation,
  });
  return (
    <>
      <input aria-label="Draft" value={draft} onChange={(event) => setDraft(event.target.value)} />
      {confirmation.confirming ? (
        <DiscardDraftDialog id="draft-discard" onConfirm={confirmation.confirmDiscard} onCancel={confirmation.keepEditing} />
      ) : null}
    </>
  );
}

function renderDraftScreen(navigationKeepsDraft?: (next: BrowserLocation) => boolean) {
  const navigation = captureNavigationBlocker();
  const onNavigateLocation = vi.fn();
  render(
    <DraftScreen
      onNavigationBlockerChange={navigation.onNavigationBlockerChange}
      onNavigateLocation={onNavigateLocation}
      {...(navigationKeepsDraft === undefined ? {} : { navigationKeepsDraft })}
    />,
  );
  return { navigation, onNavigateLocation };
}

it("stops leaving while the draft is unsaved, and leaves once the discard is confirmed", async () => {
  const user = userEvent.setup();
  const { navigation, onNavigateLocation } = renderDraftScreen();
  expect(navigation.registered()).toBe(false);

  await user.type(screen.getByLabelText("Draft"), "Host lab");

  expect(navigation.tryNavigate("/keys", "?key=a")).toBe(false);
  expect(screen.getByRole("dialog", { name: "Discard unsaved changes?" })).toBeVisible();
  expect(onNavigateLocation).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Discard" }));

  expect(onNavigateLocation).toHaveBeenCalledWith("/keys?key=a");
  expect(screen.getByLabelText("Draft")).toHaveValue("");
  expect(navigation.registered()).toBe(false);
});

it("keeps the draft and stays when editing is continued", async () => {
  const user = userEvent.setup();
  const { navigation, onNavigateLocation } = renderDraftScreen();
  await user.type(screen.getByLabelText("Draft"), "Host lab");

  navigation.tryNavigate("/keys");
  await user.click(screen.getByRole("button", { name: "Keep editing" }));

  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByLabelText("Draft")).toHaveValue("Host lab");
  expect(onNavigateLocation).not.toHaveBeenCalled();
  expect(navigation.registered()).toBe(true);
});

it("下書きを破棄すると、行き先へ移る代わりに、問い合わせに添えた続きを行う", async () => {
  const user = userEvent.setup();
  const { navigation, onNavigateLocation } = renderDraftScreen();
  const switchRunTarget = vi.fn();
  await user.type(screen.getByLabelText("Draft"), "Host lab");

  expect(navigation.askToLeave(switchRunTarget)).toBe(false);
  expect(switchRunTarget).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Discard" }));

  expect(switchRunTarget).toHaveBeenCalledOnce();
  expect(onNavigateLocation).not.toHaveBeenCalled();
  expect(navigation.registered()).toBe(false);
});

it("編集を続けたあとで、ほかの移動のために下書きを破棄しても、前の問い合わせの続きは行わない", async () => {
  const user = userEvent.setup();
  const { navigation, onNavigateLocation } = renderDraftScreen();
  const switchRunTarget = vi.fn();
  await user.type(screen.getByLabelText("Draft"), "Host lab");

  navigation.askToLeave(switchRunTarget);
  await user.click(screen.getByRole("button", { name: "Keep editing" }));
  navigation.tryNavigate("/terminal");
  await user.click(screen.getByRole("button", { name: "Discard" }));

  expect(onNavigateLocation).toHaveBeenCalledWith("/terminal");
  expect(switchRunTarget).not.toHaveBeenCalled();
});

it("lets a navigation through without asking when the screen keeps the draft there", async () => {
  const user = userEvent.setup();
  const staysOnConfig = (next: BrowserLocation) => next.pathname === "/config";
  const { navigation } = renderDraftScreen(staysOnConfig);
  await user.type(screen.getByLabelText("Draft"), "Host lab");

  expect(navigation.tryNavigate("/config")).toBe(true);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByLabelText("Draft")).toHaveValue("Host lab");
});

// TwoDraftScreen は、下書きを2つ持ち、片方だけを閉じられる画面である。
function TwoDraftScreen({ onNavigationBlockerChange }: { onNavigationBlockerChange: (blocker: NavigationBlocker | null) => void }) {
  const [kept, setKept] = useState("");
  const [closed, setClosed] = useState("");
  const confirmation = useDraftDiscardConfirmation({ dirty: kept !== "" || closed !== "", onNavigationBlockerChange });
  return (
    <>
      <input aria-label="Kept draft" value={kept} onChange={(event) => setKept(event.target.value)} />
      <input aria-label="Closed draft" value={closed} onChange={(event) => setClosed(event.target.value)} />
      <button onClick={() => confirmation.confirmBefore(() => setClosed(""), { staysOnScreen: true })}>Close</button>
      {confirmation.confirming ? (
        <DiscardDraftDialog id="draft-discard" onConfirm={confirmation.confirmDiscard} onCancel={confirmation.keepEditing} />
      ) : null}
    </>
  );
}

it.each([
  ["残った下書きがあれば、画面を離れる前の確認を続ける", "Host lab", true],
  ["下書きが残らなければ、確認をやめる", "", false],
])("画面に残る操作で下書きの片方を捨てると、%s", async (_, kept, registered) => {
  const user = userEvent.setup();
  const navigation = captureNavigationBlocker();
  render(<TwoDraftScreen onNavigationBlockerChange={navigation.onNavigationBlockerChange} />);
  if (kept !== "") await user.type(screen.getByLabelText("Kept draft"), kept);
  await user.type(screen.getByLabelText("Closed draft"), "Host nas");

  await user.click(screen.getByRole("button", { name: "Close" }));
  await user.click(screen.getByRole("button", { name: "Discard" }));

  expect(screen.getByLabelText("Closed draft")).toHaveValue("");
  expect(navigation.registered()).toBe(registered);
});

it("has the browser ask before a reload only while the draft is unsaved", async () => {
  const user = userEvent.setup();
  renderDraftScreen();
  const reload = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };

  expect(reload()).toBe(false);
  await user.type(screen.getByLabelText("Draft"), "Host lab");
  expect(reload()).toBe(true);
  await user.clear(screen.getByLabelText("Draft"));
  expect(reload()).toBe(false);
});
