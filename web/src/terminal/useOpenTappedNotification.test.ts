import { renderHook } from "@testing-library/react";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeAndroidBridge } from "../android/fakeAndroidBridge";
import { useOpenTappedNotification } from "./useOpenTappedNotification";

describe("useOpenTappedNotification", () => {
  let pending = "";

  function renderTapped({ ready }: { ready: boolean }) {
    window.sshcAndroid = fakeAndroidBridge({
      takeOpenedNotification: () => { const tag = pending; pending = ""; return tag; },
    });
    const open = vi.fn();
    const rendered = renderHook(({ on }: { on: boolean }) => useOpenTappedNotification({ ready: on, openNotifiedSession: open }), { initialProps: { on: ready } });
    return { open, ...rendered };
  }

  afterEach(() => {
    delete window.sshcAndroid;
  });

  it("opens the session of the notification that opened the app once the app is ready", () => {
    pending = "sshc-terminal-one@mirage";
    const { open, rerender } = renderTapped({ ready: false });
    expect(open).not.toHaveBeenCalled();

    rerender({ on: true });
    rerender({ on: true });

    expect(open).toHaveBeenCalledExactlyOnceWith({ runTarget: "mirage", sessionId: "one" });
  });

  it("opens the session of a notification tapped while the app is open", () => {
    const { open } = renderTapped({ ready: true });

    pending = "sshc-terminal-two";
    act(() => { window.dispatchEvent(new CustomEvent("sshc-android-notification-opened")); });

    expect(open).toHaveBeenCalledExactlyOnceWith({ runTarget: null, sessionId: "two" });
  });
});
