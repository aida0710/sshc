import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, it } from "vitest";
import { holdDraftsForLock, releaseHeldDrafts } from "./draftsAcrossLock";
import { useDraftHeldOnLock, useHeldDraft, useInputLostOnLock } from "./useDraftAcrossLock";

// Editor は、名前とパスワードを入れる画面である。パスワードは残さない。
function Editor({ name }: { name: string }) {
  const held = useHeldDraft<{ text: string }>(name);
  const [text, setText] = useState(held?.text ?? "");
  const [password, setPassword] = useState("");
  useDraftHeldOnLock(name, text === "" && password === "" ? null : { text }, password === "" ? "nothing" : "secrets");
  return (
    <>
      <input aria-label="Text" value={text} onChange={(event) => setText(event.target.value)} />
      <input aria-label="Password" value={password} onChange={(event) => setPassword(event.target.value)} />
    </>
  );
}

function OtherEditor() {
  const [text, setText] = useState("");
  useInputLostOnLock(text !== "");
  return <input aria-label="Other" value={text} onChange={(event) => setText(event.target.value)} />;
}

afterEach(() => {
  cleanup();
  releaseHeldDrafts();
});

// lock は、残せる下書きを残してから画面を閉じ、残せなかった入力を返す。
function lock() {
  const leftOut = holdDraftsForLock();
  cleanup();
  return leftOut;
}

it("ロックを解除して同じ画面を開くと、パスワード以外の下書きが戻る", async () => {
  render(<Editor name="connection" />);
  await userEvent.type(screen.getByLabelText("Text"), "pelican");
  await userEvent.type(screen.getByLabelText("Password"), "x");

  expect(lock()).toBe("secrets");
  render(<Editor name="connection" />);

  expect(screen.getByLabelText("Text")).toHaveValue("pelican");
  expect(screen.getByLabelText("Password")).toHaveValue("");
});

it("戻した下書きは、画面を閉じてもう一度開いたときには出さない", async () => {
  render(<Editor name="connection" />);
  await userEvent.type(screen.getByLabelText("Text"), "pelican");
  expect(lock()).toBe("nothing");
  render(<Editor name="connection" />);
  cleanup();

  render(<Editor name="connection" />);

  expect(screen.getByLabelText("Text")).toHaveValue("");
});

it("ほかの画面には戻さない", async () => {
  render(<Editor name="connection" />);
  await userEvent.type(screen.getByLabelText("Text"), "pelican");
  lock();

  render(<Editor name="snippet" />);

  expect(screen.getByLabelText("Text")).toHaveValue("");
});

it("下書きを残さない画面に入力があると、変更が消えることを伝える", async () => {
  render(<><Editor name="connection" /><OtherEditor /></>);
  await userEvent.type(screen.getByLabelText("Password"), "x");
  await userEvent.type(screen.getByLabelText("Other"), "x");

  expect(lock()).toBe("changes");
});
