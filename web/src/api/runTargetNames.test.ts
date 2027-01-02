import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { learnRunTargetNames, runTargetName, useRunTargetNames } from "./runTargetNames";

it("リモートセッションのIDから、今の接続名を引ける", () => {
  learnRunTargetNames([{ id: "engine-1", alias: "r100" }]);
  expect(runTargetName("engine-1")).toBe("r100");

  learnRunTargetNames([{ id: "engine-1", alias: "mirage" }, { id: "engine-2", alias: "r100" }]);

  expect(runTargetName("engine-1")).toBe("mirage");
  expect(runTargetName("engine-2")).toBe("r100");
  expect(runTargetName(null)).toBeNull();
});

it("一覧から外れたものの接続名は、出している画面のために残る", () => {
  learnRunTargetNames([{ id: "engine-1", alias: "r100" }]);
  learnRunTargetNames([]);
  expect(runTargetName("engine-1")).toBe("r100");
});

it("接続名が変わったときだけ描き直し、同じ一覧を読み直しても描き直さない", () => {
  let drawn = 0;
  renderHook(() => { useRunTargetNames(); drawn += 1; });
  act(() => learnRunTargetNames([{ id: "engine-1", alias: "r100" }]));
  const before = drawn;

  act(() => learnRunTargetNames([{ id: "engine-1", alias: "r100" }]));
  expect(drawn).toBe(before);

  act(() => learnRunTargetNames([{ id: "engine-1", alias: "mirage" }]));
  expect(drawn).toBe(before + 1);
});
