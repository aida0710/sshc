import { describe, expect, it } from "vitest";
import { watchRowsMotion } from "./rowsMotion";

function harness() {
  let time = 1_000;
  let render: (range: { start: number; end: number }) => void = () => {};
  const motion = watchRowsMotion({ rows: 20, onRender: (listener) => { render = listener; return { dispose: () => {} }; } }, () => time);
  return { motion, render: (start: number, end: number) => render({ start, end }), wait: (milliseconds: number) => { time += milliseconds; } };
}

describe("watchRowsMotion", () => {
  it("counts the screen drawn again as rows moving, and the cursor's row alone as still", () => {
    const { motion, render } = harness();
    render(5, 5);
    expect(motion.moving()).toBe(false);
    render(0, 19);
    expect(motion.moving()).toBe(true);
  });

  it("counts rows drawn part of a row along as moving", () => {
    const { motion } = harness();
    motion.moved();
    expect(motion.moving()).toBe(true);
  });

  it("calls the rows still a while after they last moved", () => {
    const { motion, render, wait } = harness();
    render(0, 19);
    wait(100);
    expect(motion.moving()).toBe(true);
    wait(300);
    expect(motion.moving()).toBe(false);
  });
});
