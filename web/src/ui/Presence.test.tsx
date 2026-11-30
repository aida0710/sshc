import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Presence } from "./Presence";

// jsdom は CSS の動きを描かないので、getAnimations が無い。消える動きを手で終えられる偽の動きを、子に1つ付ける。
function playExitMotion(): { finish: () => Promise<void>; cancel: () => Promise<void> } {
  let settle: { resolve: () => void; reject: (reason: Error) => void } = { resolve: () => {}, reject: () => {} };
  const finished = new Promise<void>((resolve, reject) => { settle = { resolve, reject }; });
  Object.defineProperty(Element.prototype, "getAnimations", {
    configurable: true,
    value: () => [{ finished, effect: { getComputedTiming: () => ({ endTime: 150 }) } }],
  });
  return {
    finish: async () => { await act(async () => { settle.resolve(); await finished; }); },
    cancel: async () => { await act(async () => { settle.reject(new Error("AbortError")); await finished.catch(() => {}); }); },
  };
}

function Tip({ shown }: { shown: boolean }) {
  return <Presence>{shown ? <p role="status">16px</p> : null}</Presence>;
}

afterEach(() => {
  Reflect.deleteProperty(Element.prototype, "getAnimations");
});

describe("Presence", () => {
  it("keeps what was shown until its exit motion ends, without taking input meanwhile", async () => {
    const motion = playExitMotion();
    const { rerender } = render(<Tip shown />);
    rerender(<Tip shown={false} />);

    const leaving = screen.getByText("16px");
    expect(leaving.parentElement).toHaveAttribute("inert");

    await motion.finish();
    expect(screen.queryByText("16px")).toBeNull();
  });

  it("takes it away at once where nothing moves", () => {
    const { rerender } = render(<Tip shown />);
    rerender(<Tip shown={false} />);
    expect(screen.queryByText("16px")).toBeNull();
  });

  it("stays when shown again before the exit motion ends", async () => {
    const motion = playExitMotion();
    const { rerender } = render(<Tip shown />);
    rerender(<Tip shown={false} />);
    rerender(<Tip shown />);

    await motion.cancel();
    expect(screen.getByRole("status")).toHaveTextContent("16px");
    expect(screen.getByRole("status").parentElement).not.toHaveAttribute("inert");
  });
});
