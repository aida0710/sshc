import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeAndroidBridge } from "../android/fakeAndroidBridge";
import { LanguageProvider } from "../i18n/context";
import { RemoteSessionFrame } from "./RemoteSessionFrame";

function renderFrame(indicator: "frame" | "label" = "frame", connecting = false) {
  render(<LanguageProvider initial="en"><RemoteSessionFrame alias="r100" color={null} indicator={indicator} connecting={connecting} /></LanguageProvider>);
  return document.querySelector<HTMLElement>("[data-remote-session-frame]")!;
}

afterEach(() => {
  delete window.sshcAndroid;
});

describe("RemoteSessionFrame", () => {
  it("rounds its corners into the screen's rounded corners in the Android app", () => {
    window.sshcAndroid = fakeAndroidBridge({
      screenCorners: vi.fn(() => '{"topLeft":[43,13],"topRight":[43,13],"bottomRight":[43,25],"bottomLeft":[0,0]}'),
    });
    const frame = renderFrame();

    expect(frame.style.borderTopLeftRadius).toBe("43px 13px");
    expect(frame.style.borderTopRightRadius).toBe("43px 13px");
    expect(frame.style.borderBottomRightRadius).toBe("43px 25px");
    expect(frame.style.borderBottomLeftRadius).toBe("0px 0px");
  });

  it("keeps square corners in a browser", () => {
    const frame = renderFrame();

    expect(frame.style.borderTopLeftRadius).toBe("");
    expect(frame.style.borderBottomRightRadius).toBe("");
  });

  it("接続先の答えを待っているあいだは、ラベルで接続中と言う", () => {
    expect(renderFrame("frame", true).textContent).toBe("Connecting: r100");
  });

  it("draws the label without the frame when only the label is chosen", () => {
    const frame = renderFrame("label");

    expect(frame.className).not.toContain("border");
    expect(frame.textContent).toBe("Remote session: r100");
  });
});
