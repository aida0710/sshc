import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeWebLocks } from "../testing/webLocks";
import { claimProgramWait } from "./programWaitClaim";

const wait = { session: { runTarget: "pelican", sessionId: "one" }, changedAt: "2026-12-08T09:00:00Z" };
const settle = () => new Promise((resolve) => setTimeout(resolve));

describe("claimProgramWait", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("gives a wait to the first tab that asks, until that tab lets it go", async () => {
    vi.stubGlobal("navigator", { locks: fakeWebLocks() });
    const [first, second, third] = [vi.fn(), vi.fn(), vi.fn()];

    const release = claimProgramWait(wait, first);
    claimProgramWait(wait, second);
    await settle();
    release();
    await settle();
    claimProgramWait(wait, third);
    await settle();

    expect(first).toHaveBeenCalledOnce();
    expect(second).not.toHaveBeenCalled();
    expect(third).toHaveBeenCalledOnce();
  });

  it("tells waits of other engines, sessions and times apart", async () => {
    vi.stubGlobal("navigator", { locks: fakeWebLocks() });
    const claimed = vi.fn();

    claimProgramWait(wait, claimed);
    claimProgramWait({ ...wait, session: { ...wait.session, runTarget: null } }, claimed);
    claimProgramWait({ ...wait, session: { ...wait.session, sessionId: "two" } }, claimed);
    claimProgramWait({ ...wait, changedAt: "2026-12-08T09:10:00Z" }, claimed);
    await settle();

    expect(claimed).toHaveBeenCalledTimes(4);
  });

  it("does not claim a wait that ended before the browser answered", async () => {
    const locks = fakeWebLocks();
    const answersLate = { request: async (...asked: Parameters<LockManager["request"]>) => { await settle(); return locks.request(...asked); } };
    vi.stubGlobal("navigator", { locks: answersLate });
    const claimed = vi.fn();

    claimProgramWait(wait, claimed)();
    await settle();
    await settle();

    expect(claimed).not.toHaveBeenCalled();
  });

  it("gives every wait where the browser has no Web Locks", () => {
    vi.stubGlobal("navigator", {});
    const claimed = vi.fn();
    claimProgramWait(wait, claimed);
    expect(claimed).toHaveBeenCalledOnce();
  });
});
