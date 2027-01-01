import { describe, expect, it } from "vitest";
import type { Overview } from "../api/config";
import { groupAfterRename, identityAfterBlockEdit, movedHostIdentity } from "./connectionMoves";

const overview = {
  hosts: [
    { identity: { path: "config", alias: "web" }, group: "prod/web" },
    { identity: { path: "config.d/db", alias: "db" }, group: "prod" },
  ],
} as unknown as Overview;

describe("movedHostIdentity", () => {
  it("finds the host under the group it moved into", () => {
    expect(movedHostIdentity(overview, "db", "prod")).toEqual({ path: "config.d/db", alias: "db" });
  });

  it("is undefined when the refreshed overview does not show the host there", () => {
    expect(movedHostIdentity(overview, "db", "staging")).toBeUndefined();
    expect(movedHostIdentity(null, "db", "prod")).toBeUndefined();
  });
});

describe("identityAfterBlockEdit", () => {
  const edited = { path: "config", alias: "web" };
  const listing = (...identities: { path: string; alias: string }[]) => ({ hosts: identities.map((identity) => ({ identity })) }) as unknown as Overview;
  const before = listing(edited, { path: "config", alias: "db" });

  it("is the one connection that appeared in the same file", () => {
    const after = listing({ path: "config", alias: "web2" }, { path: "config", alias: "db" }, { path: "config.d/new", alias: "other" });
    expect(identityAfterBlockEdit({ before, after, edited })).toEqual({ path: "config", alias: "web2" });
  });

  it("is null when the block took a name that was there already or names no connection", () => {
    expect(identityAfterBlockEdit({ before, after: listing({ path: "config", alias: "db" }, { path: "config", alias: "db" }), edited })).toBeNull();
    expect(identityAfterBlockEdit({ before, after: listing({ path: "config", alias: "" }, { path: "config", alias: "db" }), edited })).toBeNull();
  });

  it("is null when several connections appeared, rather than a guess", () => {
    const after = listing({ path: "config", alias: "web2" }, { path: "config", alias: "web3" });
    expect(identityAfterBlockEdit({ before, after, edited })).toBeNull();
  });
});

describe("groupAfterRename", () => {
  it("follows the selected group and everything below it", () => {
    expect(groupAfterRename("prod", "prod", "live")).toBe("live");
    expect(groupAfterRename("prod/web", "prod", "live")).toBe("live/web");
  });

  it("leaves a selection outside the renamed subtree alone", () => {
    expect(groupAfterRename("production", "prod", "live")).toBeNull();
    expect(groupAfterRename(undefined, "prod", "live")).toBeNull();
  });
});
