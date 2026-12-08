import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createJoystickDriver } from "./joystickDriver";
import type { JoystickRepeat } from "./joystickRepeat";

const repeat: JoystickRepeat = { delayMilliseconds: 400, verticalPerSecond: 10, horizontalPerSecond: 25 };

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

function driveJoystick(settings: JoystickRepeat = repeat) {
  const sent: string[] = [];
  const directions: (string | null)[] = [];
  const driver = createJoystickDriver({
    send: (direction) => sent.push(direction),
    repeat: () => settings,
    onDirection: (direction) => directions.push(direction),
  });
  return { driver, sent, directions };
}

describe("createJoystickDriver", () => {
  it("sends nothing for a plain tap", () => {
    const { driver, sent } = driveJoystick();
    driver.move({ x: 2, y: 1 });
    driver.release({ x: 3, y: 2 });
    vi.advanceTimersByTime(2_000);
    expect(sent).toEqual([]);
  });

  it("sends one arrow for a quick flick, even one whose only position is where it let go", () => {
    const { driver, sent } = driveJoystick();
    driver.release({ x: 1, y: -30 });
    vi.advanceTimersByTime(2_000);
    expect(sent).toEqual(["ArrowUp"]);
  });

  it("sends an arrow as soon as it is pushed, then repeats after the delay at the speed for its axis", () => {
    const { driver, sent } = driveJoystick();
    driver.move({ x: 0, y: 20 });
    expect(sent).toEqual(["ArrowDown"]);
    vi.advanceTimersByTime(399);
    expect(sent).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sent).toHaveLength(2);
    // 上下は1秒に10回。
    vi.advanceTimersByTime(1_000);
    expect(sent).toHaveLength(12);

    driver.move({ x: 30, y: 2 });
    vi.advanceTimersByTime(400 + 1_000);
    // 左右へ倒し直すと、すぐ1回送り、待ちのあと1秒に25回。
    expect(sent.slice(12)).toHaveLength(1 + 1 + 25);
    expect(new Set(sent.slice(12))).toEqual(new Set(["ArrowRight"]));
  });

  it("does not flicker between arrows while the finger wobbles across the diagonal", () => {
    const { driver, sent, directions } = driveJoystick();
    for (const offset of [{ x: 3, y: -22 }, { x: 20, y: -19 }, { x: 22, y: -18 }, { x: 19, y: -21 }]) driver.move(offset);
    expect(sent).toEqual(["ArrowUp"]);
    expect(directions).toEqual(["ArrowUp"]);
  });

  it("stops repeating once it is let go or taken away", () => {
    const released = driveJoystick();
    released.driver.move({ x: 0, y: -20 });
    released.driver.release({ x: 0, y: -20 });
    vi.advanceTimersByTime(2_000);
    expect(released.sent).toEqual(["ArrowUp"]);
    expect(released.directions).toEqual(["ArrowUp", null]);

    const cancelled = driveJoystick();
    cancelled.driver.move({ x: -20, y: 0 });
    cancelled.driver.cancel();
    vi.advanceTimersByTime(2_000);
    expect(cancelled.sent).toEqual(["ArrowLeft"]);
  });

  it("stops repeating when the finger comes back to the middle, and starts again when pushed out", () => {
    const { driver, sent } = driveJoystick();
    driver.move({ x: 0, y: -20 });
    driver.move({ x: 0, y: -2 });
    vi.advanceTimersByTime(2_000);
    expect(sent).toEqual(["ArrowUp"]);
    driver.move({ x: 0, y: -20 });
    expect(sent).toEqual(["ArrowUp", "ArrowUp"]);
  });
});
