import { afterEach, expect, it } from "vitest";
import { startupStylesLoaded } from "./startupStyles";

function addStyle(sheet: object | null = null): HTMLLinkElement {
  const style = document.createElement("link");
  style.rel = "stylesheet";
  Object.defineProperty(style, "sheet", { value: sheet });
  document.head.append(style);
  return style;
}

async function startedAfter(arrive: () => void): Promise<boolean> {
  let started = false;
  void startupStylesLoaded(document).then(() => { started = true; });
  arrive();
  // 解決の知らせは Promise の順番で届くので、次のタスクまで待てば、届くものはすべて届いている。
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  return started;
}

afterEach(() => document.head.replaceChildren());

it("starts at once when the page reads no style sheet", async () => {
  expect(await startedAfter(() => {})).toBe(true);
});

it("starts once every style sheet has arrived", async () => {
  const styles = [addStyle(), addStyle()];
  expect(await startedAfter(() => styles[0]?.dispatchEvent(new Event("load")))).toBe(false);
  expect(await startedAfter(() => styles.forEach((style) => style.dispatchEvent(new Event("load"))))).toBe(true);
});

it("starts at once when every style sheet arrived before the code ran", async () => {
  addStyle({ cssRules: [{}] });
  expect(await startedAfter(() => {})).toBe(true);
});

it("does not start when a style sheet did not arrive, whether the browser hides what is in it or says it is empty", async () => {
  const hidden = addStyle({ get cssRules() { throw new DOMException("not readable", "SecurityError"); } });
  expect(await startedAfter(() => hidden.dispatchEvent(new Event("error")))).toBe(false);
  hidden.remove();
  addStyle({ cssRules: [] });
  expect(await startedAfter(() => {})).toBe(false);
});
