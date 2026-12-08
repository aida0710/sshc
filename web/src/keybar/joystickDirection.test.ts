import { describe, expect, it } from "vitest";
import { joystickDirection, joystickEngageDistance, joystickReleaseDistance } from "./joystickDirection";

describe("joystickDirection", () => {
  it("sends nothing while the finger only rests on the key", () => {
    expect(joystickDirection({ x: 3, y: -4 }, null)).toBeNull();
    expect(joystickDirection({ x: 0, y: -(joystickEngageDistance - 1) }, null)).toBeNull();
  });

  it("picks the arrow the finger leans toward most", () => {
    expect(joystickDirection({ x: 2, y: -20 }, null)).toBe("ArrowUp");
    expect(joystickDirection({ x: -3, y: 20 }, null)).toBe("ArrowDown");
    expect(joystickDirection({ x: -20, y: 5 }, null)).toBe("ArrowLeft");
    expect(joystickDirection({ x: 20, y: -5 }, null)).toBe("ArrowRight");
  });

  it("takes up or down for a lean exactly on the diagonal, the arrows lists and history move with", () => {
    expect(joystickDirection({ x: 15, y: -15 }, null)).toBe("ArrowUp");
  });

  it("keeps the arrow while the finger wobbles either side of the diagonal", () => {
    let direction = joystickDirection({ x: 4, y: -24 }, null);
    for (const offset of [{ x: 20, y: -18 }, { x: 24, y: -20 }, { x: 18, y: -22 }, { x: 26, y: -19 }]) {
      direction = joystickDirection(offset, direction);
      expect(direction).toBe("ArrowUp");
    }
  });

  it("turns to the other arrow once the finger clearly leans that way", () => {
    expect(joystickDirection({ x: 30, y: -12 }, "ArrowUp")).toBe("ArrowRight");
    expect(joystickDirection({ x: 6, y: 30 }, "ArrowLeft")).toBe("ArrowDown");
  });

  it("keeps sending while the finger eases back toward the middle, and stops near it", () => {
    expect(joystickDirection({ x: 0, y: -(joystickEngageDistance - 3) }, "ArrowUp")).toBe("ArrowUp");
    expect(joystickDirection({ x: 0, y: -(joystickReleaseDistance - 1) }, "ArrowUp")).toBeNull();
  });

  it("follows the finger straight through to the opposite arrow", () => {
    expect(joystickDirection({ x: 1, y: 20 }, "ArrowUp")).toBe("ArrowDown");
  });
});
