import { afterEach, describe, expect, it, vi } from "vitest";
import { terminalCardFocus } from "./terminalCardFocus";

const typingPlace = { focus: vi.fn(), focusLastUsed: vi.fn() };
// 広い画面では、カードは自分から出る。スマホでは、［お知らせ］のボタンを押して開いた知らせの中に出る。
const onWideScreen = { active: true, openedByPerson: false, typingPlace };
const inOpenedNotices = { active: true, openedByPerson: true, typingPlace };

afterEach(() => document.body.replaceChildren());

// focusNew は、tag の要素を1つ置いて、フォーカスする。
function focusNew(tag: "button" | "textarea") {
  const element = document.createElement(tag);
  document.body.append(element);
  element.focus();
}

describe("terminalCardFocus", () => {
  it.each(["host-key", "host-key-change"] as const)("a %s card, which holds up the connection, takes the focus in the pane worked in", (kind) => {
    focusNew("textarea");
    expect(terminalCardFocus(kind, onWideScreen).take()).toBe(true);
    expect(terminalCardFocus(kind, { ...onWideScreen, active: false }).take()).toBe(false);
    expect(terminalCardFocus(kind, inOpenedNotices).take()).toBe(true);
  });

  it.each(["password-save", "notification-permission"] as const)("a %s card, which can wait, never takes the focus from where the person types", (kind) => {
    focusNew("textarea");
    expect(terminalCardFocus(kind, onWideScreen).take()).toBe(false);
    expect(terminalCardFocus(kind, inOpenedNotices).take()).toBe(false);
  });

  it.each(["password-save", "notification-permission"] as const)("a %s card takes the focus in the notices the person opened while typing nowhere", (kind) => {
    // どこにもフォーカスが無いのは、前の問いに答えたあとと、押したボタンがフォーカスを受け取らないブラウザ（Safari）である。
    expect(terminalCardFocus(kind, inOpenedNotices).take()).toBe(true);
    expect(terminalCardFocus(kind, onWideScreen).take()).toBe(false);
    focusNew("button");
    expect(terminalCardFocus(kind, inOpenedNotices).take()).toBe(true);
  });

  it("the card about the previous shell's program takes the focus only in the notices a phone opened", () => {
    focusNew("textarea");
    expect(terminalCardFocus("resume-program", onWideScreen).take()).toBe(false);
    expect(terminalCardFocus("resume-program", inOpenedNotices).take()).toBe(true);
  });
});
