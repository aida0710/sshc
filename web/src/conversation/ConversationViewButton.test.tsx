import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ConversationViewButton, nextConversationView } from "./ConversationViewButton";

describe("nextConversationView", () => {
  it("2つを並べる幅があれば、ターミナル、横並び、チャットの順に回る", () => {
    expect(nextConversationView("terminal", true)).toBe("split");
    expect(nextConversationView("split", true)).toBe("conversation");
    expect(nextConversationView("conversation", true)).toBe("terminal");
  });

  it("並べる幅が無ければ、ターミナルとチャットを行き来する", () => {
    expect(nextConversationView("terminal", false)).toBe("conversation");
    expect(nextConversationView("conversation", false)).toBe("terminal");
  });
});

describe("ConversationViewButton", () => {
  it("今の形と次の形を名前で言い、押すと次の形にする", async () => {
    const onChange = vi.fn();
    render(<ConversationViewButton view="split" splitFits mobile={false} onChange={onChange} />);
    await userEvent.click(screen.getByRole("button", { name: "Switch view (now: Side by side, next: Chat)" }));
    expect(onChange).toHaveBeenCalledWith("conversation");
  });
});
