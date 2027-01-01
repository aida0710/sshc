import { renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { useStillInUse } from "./useStillInUse";

it("始めたときの値から替わると使っていないと答え、戻ると使っていると答える", () => {
  const { result, rerender } = renderHook(({ engine }) => useStillInUse(engine), { initialProps: { engine: "mirage" } });
  const startedOnMirage = result.current;
  expect(startedOnMirage()).toBe(true);

  rerender({ engine: "pelican" });
  expect(startedOnMirage()).toBe(false);
  expect(result.current()).toBe(true);

  rerender({ engine: "mirage" });
  expect(startedOnMirage()).toBe(true);
});
