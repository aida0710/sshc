import { describe, expect, it } from "vitest";
import { paneSessionIds } from "./layout";
import { activeSplitView, emptySplitGroups, reduceSplitGroups, splitPlacementOf, type SplitGroupsState } from "./splitGroups";
import { paneNeighbour } from "./splitPlacement";

// r100 の右に mirage、mirage の下に pelican を並べた分割。
function threePanes(): SplitGroupsState {
  let state = reduceSplitGroups(emptySplitGroups, { type: "select", sessionId: "r100" });
  state = reduceSplitGroups(state, { type: "split", sourceSessionId: "mirage", targetSessionId: "r100", edge: "right" });
  return reduceSplitGroups(state, { type: "split", sourceSessionId: "pelican", targetSessionId: "mirage", edge: "bottom" });
}

function closeAndRestore(state: SplitGroupsState, sessionId: string, between = (closed: SplitGroupsState) => closed) {
  const placement = splitPlacementOf(state.groups, sessionId);
  const closed = between(reduceSplitGroups(state, { type: "prune", sessionIds: new Set([sessionId]) }));
  return reduceSplitGroups(closed, { type: "restore", sessionIds: [sessionId], placement });
}

describe("bringing a closed session back into its split", () => {
  it("puts it back where it was, with the pane sizes it had, when nothing else changed", () => {
    const resized = reduceSplitGroups(threePanes(), { type: "resize", path: [], ratio: 70 });
    const restored = closeAndRestore(resized, "pelican");
    expect(activeSplitView(restored).root).toEqual(activeSplitView(resized).root);
    expect(activeSplitView(restored).activeSessionId).toBe("pelican");
  });

  it("puts it back after the other panes were only resized", () => {
    const state = threePanes();
    const restored = closeAndRestore(state, "pelican", (closed) => reduceSplitGroups(closed, { type: "resize", path: [], ratio: 30 }));
    expect(paneSessionIds(activeSplitView(restored).root)).toEqual(["r100", "mirage", "pelican"]);
    expect(activeSplitView(restored).root).toMatchObject({ direction: "horizontal", second: { direction: "vertical" } });
  });

  it("builds the split again under its number when closing left a single pane", () => {
    let pair = reduceSplitGroups(emptySplitGroups, { type: "select", sessionId: "r100" });
    pair = reduceSplitGroups(pair, { type: "split", sourceSessionId: "dunlin", targetSessionId: "r100", edge: "left" });
    const restored = closeAndRestore(pair, "dunlin", (closed) => {
      expect(closed.groups).toEqual([]);
      return closed;
    });
    expect(restored.groups.map((group) => group.number)).toEqual([pair.groups[0]!.number]);
    expect(paneSessionIds(activeSplitView(restored).root)).toEqual(["dunlin", "r100"]);
  });

  it("goes beside the pane it was next to when the split changed while it was closed", () => {
    const state = threePanes();
    // 閉じているあいだに、r100 を外してから dunlin を mirage の左に足した。
    const restored = closeAndRestore(state, "pelican", (closed) => {
      const without = reduceSplitGroups(closed, { type: "prune", sessionIds: new Set(["r100"]) });
      return reduceSplitGroups(reduceSplitGroups(without, { type: "select", sessionId: "mirage" }),
        { type: "split", sourceSessionId: "dunlin", targetSessionId: "mirage", edge: "left" });
    });
    const panes = paneSessionIds(activeSplitView(restored).root);
    expect(panes).toEqual(["dunlin", "mirage", "pelican"]);
    expect(activeSplitView(restored).activeSessionId).toBe("pelican");
  });

  it("puts the whole split back as it was when every pane in it was closed and comes back together", () => {
    const state = reduceSplitGroups(threePanes(), { type: "resize", path: [], ratio: 30 });
    const ids = ["r100", "mirage", "pelican"];
    const placement = splitPlacementOf(state.groups, "r100");
    const closed = reduceSplitGroups(state, { type: "prune", sessionIds: new Set(ids) });
    const restored = reduceSplitGroups(closed, { type: "restore", sessionIds: ids, placement });
    expect(restored.groups.map((group) => group.number)).toEqual(state.groups.map((group) => group.number));
    expect(activeSplitView(restored).root).toEqual(activeSplitView(state).root);
    expect(activeSplitView(restored).activeSessionId).toBe(activeSplitView(state).activeSessionId);
  });

  it("is shown on its own when it was not in a split", () => {
    const restored = reduceSplitGroups(threePanes(), { type: "restore", sessionIds: ["dunlin"], placement: null });
    expect(restored.activeGroupNumber).toBeNull();
    expect(activeSplitView(restored).root).toEqual({ sessionId: "dunlin" });
  });
});

describe("the pane a closed pane was next to", () => {
  it("is the nearest pane on the other side, and says on which side the closed one was", () => {
    const root = activeSplitView(threePanes()).root;
    expect(paneNeighbour(root, "pelican")).toEqual({ sessionId: "mirage", edge: "bottom" });
    expect(paneNeighbour(root, "r100")).toEqual({ sessionId: "mirage", edge: "left" });
    expect(paneNeighbour(root, "dunlin")).toBeNull();
  });
});
