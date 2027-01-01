import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useReloadButtonFits } from "./useReloadButtonFits";

afterEach(() => { vi.restoreAllMocks(); });

const buttonWidth = 40;

// layOutHeader は、幅 rowWidth のヘッダーに、全文で nameWidth の名前と、少なくとも keptWidth の行き先と、ボタンを並べたときの
// 幅を答える。jsdom は幅を測らず、どれも 0 と答えるためである。
function layOutHeader({ rowWidth, nameWidth, keptWidth }: { rowWidth: number; nameWidth: number; keptWidth: number }) {
  const roomBesideButton = () => rowWidth - (screen.queryByRole("button") === null ? 0 : buttonWidth);
  const shownNameWidth = () => Math.min(nameWidth, roomBesideButton() - keptWidth);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(buttonWidth);
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(nameWidth);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
    return this.dataset.testid === "name" ? shownNameWidth() : roomBesideButton() - shownNameWidth();
  });
}

function Header({ keptWidth }: { keptWidth: number }) {
  const { fits, room, button } = useReloadButtonFits({ offered: true, title: "deploy logs" });
  return (
    <div>
      <span ref={room.name} data-testid="name">deploy logs</span>
      <div ref={room.rest} style={{ minWidth: `${keptWidth}px` }} />
      {fits ? <button ref={button} type="button">Reload terminal</button> : null}
    </div>
  );
}

describe("useReloadButtonFits", () => {
  it("名前も行き先も入る幅なら、ボタンをヘッダーに出す", () => {
    layOutHeader({ rowWidth: 400, nameWidth: 200, keptWidth: 80 });
    render(<Header keptWidth={80} />);

    expect(screen.getByRole("button", { name: "Reload terminal" })).toBeVisible();
  });

  it("行き先に残す幅を使わないと入らないボタンは、ヘッダーに戻さない", () => {
    // ボタンを外すと名前は全部見え、行き先に 100px 残る。そのうち 80px は行き先のもので、ボタンに回せるのは 20px だけである。
    layOutHeader({ rowWidth: 300, nameWidth: 200, keptWidth: 80 });
    render(<Header keptWidth={80} />);

    expect(screen.queryByRole("button", { name: "Reload terminal" })).toBeNull();
  });
});
