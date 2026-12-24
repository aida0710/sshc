import { act, render, screen } from "@testing-library/react";
import { useEffect, useRef } from "react";
import { describe, expect, it } from "vitest";
import type { TerminalNotice } from "./terminalNotice";
import { useCardAnnouncement } from "./useCardAnnouncement";

const savePassword: TerminalNotice = { kind: "password-save", key: "s1\npassword-save" };
const resumeProgram: TerminalNotice = { kind: "resume-program", key: "s1\nresume" };
const question = "Save this password to the Vault for this connection?";

// Card は、出たときにフォーカスを取るか取らないかのカードの代わりである。
function Card({ takesFocus }: { takesFocus: boolean }) {
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (takesFocus) element.current?.focus();
  }, [takesFocus]);
  return <div ref={element} tabIndex={-1}>card</div>;
}

function TerminalWithCard({ shownCard, takesFocus = false, active = true }: { shownCard: TerminalNotice | null; takesFocus?: boolean; active?: boolean }) {
  const cardFrameRef = useRef<HTMLDivElement>(null);
  const announcement = useCardAnnouncement({ shownCard, cardFrameRef, active });
  return (
    <>
      <p data-testid="announcement">{announcement}</p>
      {shownCard === null ? null : <div ref={cardFrameRef}><Card takesFocus={takesFocus} /></div>}
    </>
  );
}

const announcement = () => screen.getByTestId("announcement");

describe("useCardAnnouncement", () => {
  it("フォーカスを取らずに出たカードの問いを、出ているあいだだけ返す", () => {
    const { rerender } = render(<TerminalWithCard shownCard={null} />);
    expect(announcement()).toBeEmptyDOMElement();
    act(() => rerender(<TerminalWithCard shownCard={savePassword} />));
    expect(announcement()).toHaveTextContent(question);
    act(() => rerender(<TerminalWithCard shownCard={null} />));
    expect(announcement()).toBeEmptyDOMElement();
  });

  it("フォーカスが移ったカードと、上の帯が同じことを言うカードは、読み上げない", () => {
    const { unmount } = render(<TerminalWithCard shownCard={savePassword} takesFocus />);
    expect(screen.getByText("card")).toHaveFocus();
    expect(announcement()).toBeEmptyDOMElement();
    unmount();
    render(<TerminalWithCard shownCard={resumeProgram} />);
    expect(announcement()).toBeEmptyDOMElement();
  });

  it("作業していないペインの問いは、そのペインに移ったときに読み上げ、ペインを行き来しても読み直さない", () => {
    const { rerender } = render(<TerminalWithCard shownCard={savePassword} active={false} />);
    expect(announcement()).toBeEmptyDOMElement();
    rerender(<TerminalWithCard shownCard={savePassword} />);
    expect(announcement()).toHaveTextContent(question);

    // 読み上げの領域は、中身が変わるたびに読まれる。
    const changes = new MutationObserver(() => undefined);
    changes.observe(announcement(), { childList: true, characterData: true, subtree: true });
    rerender(<TerminalWithCard shownCard={savePassword} active={false} />);
    rerender(<TerminalWithCard shownCard={savePassword} />);
    expect(changes.takeRecords()).toEqual([]);
  });

  it("作業していないペインで同じ問いがもう一度出ても、そのペインに移るまで読み上げない", () => {
    const { rerender } = render(<TerminalWithCard shownCard={savePassword} />);
    rerender(<TerminalWithCard shownCard={null} active={false} />);
    rerender(<TerminalWithCard shownCard={savePassword} active={false} />);
    expect(announcement()).toBeEmptyDOMElement();
    rerender(<TerminalWithCard shownCard={savePassword} />);
    expect(announcement()).toHaveTextContent(question);
  });
});
