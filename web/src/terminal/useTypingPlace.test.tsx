import { act, render, screen } from "@testing-library/react";
import type { Terminal } from "@xterm/xterm";
import { useRef } from "react";
import { describe, expect, it } from "vitest";
import { useTypingPlace, type TypingPlace } from "./useTypingPlace";

// Places は、ターミナルの代わりの欄と、チャットの入力欄と、見出しのボタンを並べる。
function Places({ view, active = true, touch = false, onPlace }: { view: "terminal" | "split" | "chat"; active?: boolean; touch?: boolean; onPlace?: (place: TypingPlace) => void }) {
  const terminalField = useRef<HTMLTextAreaElement>(null);
  const terminal = useRef<Terminal | null>({ focus: () => terminalField.current?.focus(), get textarea() { return terminalField.current ?? undefined; } } as Terminal);
  const place = useTypingPlace({ terminal, chatCoversTerminal: view === "chat", active, touch });
  onPlace?.(place);
  return (
    <section onFocus={place.rememberFocused}>
      <button type="button">header</button>
      <div inert={view === "chat"}><textarea ref={terminalField} aria-label="terminal" /></div>
      {view === "terminal" ? null : <textarea ref={place.chatField} aria-label="chat" />}
    </section>
  );
}

const terminal = () => screen.getByLabelText("terminal");
const chat = () => screen.getByLabelText("chat");

describe("useTypingPlace", () => {
  it("打っていたターミナルをチャットが覆うと、チャットの入力欄に移り、戻るとターミナルに移る", () => {
    const { rerender } = render(<Places view="terminal" />);
    act(() => terminal().focus());
    rerender(<Places view="chat" />);
    expect(chat()).toHaveFocus();
    rerender(<Places view="terminal" />);
    expect(terminal()).toHaveFocus();
  });

  it("見出しのボタンで表示を替えたときは、ボタンからフォーカスを取らない", () => {
    const { rerender } = render(<Places view="terminal" />);
    act(() => screen.getByRole("button", { name: "header" }).focus());
    rerender(<Places view="chat" />);
    expect(screen.getByRole("button", { name: "header" })).toHaveFocus();
  });

  it("横並びでは、打つ場所はターミナルで、チャットの中で操作したあとだけ入力欄に移す", () => {
    let place: TypingPlace | undefined;
    render(<Places view="split" onPlace={(given) => { place = given; }} />);
    act(() => place!.focus());
    expect(terminal()).toHaveFocus();
    act(() => place!.focusChatField());
    expect(chat()).toHaveFocus();
  });

  it("横並びで focusLastUsed は、あいだにボタンを押していても、最後に打っていたほうへ戻す", () => {
    let place: TypingPlace | undefined;
    const { rerender } = render(<Places view="split" onPlace={(given) => { place = given; }} />);
    for (const used of [chat(), terminal()]) {
      act(() => used.focus());
      act(() => screen.getByRole("button", { name: "header" }).focus());
      act(() => place!.focusLastUsed());
      expect(used).toHaveFocus();
    }
    // 打っていたチャットが閉じれば、残っているターミナルに戻す。
    act(() => chat().focus());
    rerender(<Places view="terminal" onPlace={(given) => { place = given; }} />);
    act(() => place!.focusLastUsed());
    expect(terminal()).toHaveFocus();
  });

  it.each([{ touch: true }, { active: false }])("タッチの画面と、作業していないペイン（%o）では、覆われてもフォーカスを取らない", (given) => {
    const { rerender } = render(<Places view="terminal" {...given} />);
    rerender(<Places view="chat" {...given} />);
    expect(document.body).toHaveFocus();
  });
});
