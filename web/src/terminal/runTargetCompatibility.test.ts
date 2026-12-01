import { describe, expect, it } from "vitest";
import { ApiError } from "../api/client";
import { compatibilityChangeOf, compatibilitySidesOf, isThisMachineOlder } from "./runTargetCompatibility";

const incompatible = (thisMachine: number, remote: number) =>
  new ApiError("remote_engine_incompatible", 409, { code: "remote_engine_incompatible", message: "", runTargetCompatibility: { thisMachine, remote } });

describe("isThisMachineOlder", () => {
  it("接続先の番号のほうが大きいときだけ、このマシンが古いと答える", () => {
    expect(isThisMachineOlder(compatibilitySidesOf(incompatible(5, 6)))).toBe(true);
    expect(isThisMachineOlder(compatibilitySidesOf(incompatible(5, 4)))).toBe(false);
  });

  it("番号を書かない古い接続先は、接続先が古いものとして扱う", () => {
    expect(isThisMachineOlder(compatibilitySidesOf(incompatible(5, 0)))).toBe(false);
  });

  it("互換でないこと以外の断りでは、どちらが古いとも答えない", () => {
    const locked = new ApiError("remote_engine_vault_locked", 409, { code: "remote_engine_vault_locked", message: "" });
    expect(compatibilitySidesOf(locked)).toBeNull();
    expect(isThisMachineOlder(compatibilitySidesOf(locked))).toBe(false);
    expect(isThisMachineOlder(compatibilitySidesOf(null))).toBe(false);
  });
});

describe("compatibilityChangeOf", () => {
  const known = { current: 5, latest: { version: "v0.72.0", compatibility: 6 } };

  it("最新のリリースへ更新するときは、そのリリースの番号になる", () => {
    expect(compatibilityChangeOf({ known, from: 5, target: "v0.72.0" })).toEqual({ from: 5, to: 6 });
    expect(compatibilityChangeOf({ known, from: 4, target: null })).toEqual({ from: 4, to: 6 });
  });

  it("番号を知らないバージョンへの更新と、番号を読めていないときは、更新後の番号を分からないとする", () => {
    expect(compatibilityChangeOf({ known, from: 5, target: "v0.73.0" })).toEqual({ from: 5, to: null });
    expect(compatibilityChangeOf({ known: { current: 5 }, from: 5, target: null })).toEqual({ from: 5, to: null });
    expect(compatibilityChangeOf({ known: null, from: 5, target: null })).toEqual({ from: 5, to: null });
  });
});
