import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useSectionRoute } from "./useSectionRoute";

afterEach(() => {
  window.history.replaceState(null, "", "/");
  vi.restoreAllMocks();
});

describe("useSectionRoute", () => {
  it("reads a direct deep link and pushes a new section URL", () => {
    window.history.replaceState(null, "", "/connections/servers?path=config&host=bastion&panel=basic");
    const pushed = vi.spyOn(window.history, "pushState");
    const { result } = renderHook(() => useSectionRoute());

    expect(result.current.route).toMatchObject({ kind: "section", section: "Connections" });
    expect(result.current.location).toEqual({
      pathname: "/connections/servers",
      search: "?path=config&host=bastion&panel=basic",
    });

    act(() => {
      result.current.navigate("Keys");
    });

    expect(pushed).toHaveBeenCalledWith(
      expect.objectContaining({ __sshcNavigationPoint: 1 }),
      "",
      "/keys",
    );
    expect(window.location.pathname).toBe("/keys");
    expect(result.current.route).toMatchObject({ kind: "section", section: "Keys" });
  });

  it("pushes and replaces internal locations while updating consumers", () => {
    const pushed = vi.spyOn(window.history, "pushState");
    const replaced = vi.spyOn(window.history, "replaceState");
    const { result } = renderHook(() => useSectionRoute());

    act(() => {
      result.current.navigateLocation("/connections/servers?path=config&host=bastion&panel=basic");
    });

    expect(pushed).toHaveBeenCalledWith(
      expect.objectContaining({ __sshcNavigationPoint: 1 }),
      "",
      "/connections/servers?path=config&host=bastion&panel=basic",
    );
    expect(result.current.location.search).toBe("?path=config&host=bastion&panel=basic");
    expect(result.current.route).toMatchObject({ kind: "section", section: "Connections" });

    act(() => {
      result.current.navigateLocation(
        "/connections/servers?path=config&host=bastion&panel=advanced&advanced=raw",
        { replace: true },
      );
    });

    expect(replaced).toHaveBeenCalledWith(
      expect.objectContaining({ __sshcNavigationPoint: 1 }),
      "",
      "/connections/servers?path=config&host=bastion&panel=advanced&advanced=raw",
    );
    expect(result.current.location.search).toBe("?path=config&host=bastion&panel=advanced&advanced=raw");
  });

  it("reparses the real pathname rather than history state on popstate", () => {
    const { result } = renderHook(() => useSectionRoute());

    act(() => {
      window.history.pushState({ section: "Connections" }, "", "/history");
      window.dispatchEvent(new PopStateEvent("popstate", { state: { section: "Connections" } }));
    });

    expect(result.current.route).toMatchObject({ kind: "section", section: "History" });
    expect(result.current.location).toEqual({ pathname: "/history", search: "" });
  });

  it("reparses query state on popstate even within the same section", () => {
    window.history.replaceState(null, "", "/connections/servers?path=config&host=bastion&panel=basic");
    const { result } = renderHook(() => useSectionRoute());

    act(() => {
      window.history.pushState(null, "", "/connections/servers?path=conf.d%2F10-home.conf&host=nas&panel=advanced&advanced=jump");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });

    expect(result.current.location.search).toBe(
      "?path=conf.d%2F10-home.conf&host=nas&panel=advanced&advanced=jump",
    );
  });

  it("canonicalizes one trailing slash without adding history and retains the query", () => {
    window.history.replaceState(null, "", "/connections/?source=test");
    const pushed = vi.spyOn(window.history, "pushState");
    const replaced = vi.spyOn(window.history, "replaceState");

    const { result } = renderHook(() => useSectionRoute());

    expect(window.location.pathname).toBe("/connections");
    expect(window.location.search).toBe("?source=test");
    expect(replaced).toHaveBeenLastCalledWith(
      expect.objectContaining({ __sshcNavigationPoint: 0 }),
      "",
      "/connections?source=test",
    );
    expect(pushed).not.toHaveBeenCalled();
    expect(result.current.route).toEqual({
      kind: "section",
      section: "Connections",
      canonicalPath: "/connections",
      canonical: true,
    });
  });

  it("keeps an unknown URL unchanged", () => {
    window.history.replaceState(null, "", "/missing?source=test");
    const pushed = vi.spyOn(window.history, "pushState");
    const replaced = vi.spyOn(window.history, "replaceState");

    const { result } = renderHook(() => useSectionRoute());

    expect(result.current.route).toEqual({ kind: "not-found", pathname: "/missing" });
    expect(window.location.pathname).toBe("/missing");
    expect(window.location.search).toBe("?source=test");
    expect(pushed).not.toHaveBeenCalled();
    expect(replaced).toHaveBeenCalledOnce();
    expect(replaced).toHaveBeenCalledWith(
      expect.objectContaining({ __sshcNavigationPoint: 0 }),
      "",
    );
  });

  it("restores the history position when an in-memory blocker rejects popstate navigation", () => {
    window.history.replaceState(null, "", "/connections/servers?path=config&host=bastion&panel=basic");
    const { result } = renderHook(() => useSectionRoute());
    const detailState = window.history.state;

    act(() => {
      result.current.navigate("Keys");
    });
    const keysState = window.history.state;
    const blocker = vi.fn(() => false);
    const moved = vi.spyOn(window.history, "go").mockImplementation(() => undefined);

    act(() => {
      result.current.setNavigationBlocker(blocker);
    });
    act(() => {
      result.current.navigate("History");
    });

    expect(window.location.pathname).toBe("/keys");
    expect(result.current.route).toMatchObject({ kind: "section", section: "Keys" });

    act(() => {
      window.history.replaceState(
        detailState,
        "",
        "/connections/servers?path=config&host=bastion&panel=basic",
      );
      window.dispatchEvent(new PopStateEvent("popstate", { state: detailState }));
    });

    expect(moved).toHaveBeenCalledWith(1);
    expect(result.current.route).toMatchObject({ kind: "section", section: "Keys" });

    act(() => {
      window.history.replaceState(keysState, "", "/keys");
      window.dispatchEvent(new PopStateEvent("popstate", { state: keysState }));
    });

    expect(blocker).toHaveBeenCalledTimes(2);
    expect(result.current.route).toMatchObject({ kind: "section", section: "Keys" });
  });

  it("離れてよいかだけを尋ねるときは、移らず、破棄したあとに続けることを画面に渡す", () => {
    window.history.replaceState(null, "", "/keys");
    const { result } = renderHook(() => useSectionRoute());
    const afterDiscard = vi.fn();
    expect(result.current.mayLeaveFor("Terminal", afterDiscard)).toBe(true);

    const blocker = vi.fn(() => false);
    act(() => {
      result.current.setNavigationBlocker(blocker);
    });

    expect(result.current.mayLeaveFor("Terminal", afterDiscard)).toBe(false);
    expect(blocker).toHaveBeenCalledExactlyOnceWith({ pathname: "/terminal", search: "", afterDiscard });
    expect(window.location.pathname).toBe("/keys");
    expect(afterDiscard).not.toHaveBeenCalled();
  });

  it("allows navigation after the blocker is cleared", () => {
    const { result } = renderHook(() => useSectionRoute());
    act(() => {
      result.current.setNavigationBlocker(() => false);
    });
    act(() => {
      result.current.setNavigationBlocker(null);
    });
    act(() => {
      result.current.navigate("Keys");
    });

    expect(window.location.pathname).toBe("/keys");
    expect(result.current.route).toMatchObject({ kind: "section", section: "Keys" });
  });

  it("does not duplicate the current route and removes non-route URL data", () => {
    window.history.replaceState(null, "", "/keys?source=test#panel");
    const pushed = vi.spyOn(window.history, "pushState");
    const replaced = vi.spyOn(window.history, "replaceState");
    const { result } = renderHook(() => useSectionRoute());

    act(() => {
      result.current.navigate("Keys");
    });

    expect(pushed).not.toHaveBeenCalled();
    expect(replaced).toHaveBeenLastCalledWith(
      expect.objectContaining({ __sshcNavigationPoint: 0 }),
      "",
      "/keys",
    );
    expect(window.location.href).toBe(`${window.location.origin}/keys`);
  });

  it("tells where the page is now while the presenter has yet to draw it there", () => {
    const changesToDraw: Array<() => void> = [];
    const drawLater = (change: () => void) => { changesToDraw.push(change); };
    const { result } = renderHook(() => useSectionRoute({ present: drawLater }));

    act(() => {
      result.current.navigateLocation("/connections/servers?host=bastion");
    });

    expect(result.current.location).toEqual({ pathname: "/", search: "" });
    expect(result.current.currentLocation()).toEqual({ pathname: "/connections/servers", search: "?host=bastion" });

    act(() => {
      changesToDraw.forEach((change) => change());
    });

    expect(result.current.location).toEqual({ pathname: "/connections/servers", search: "?host=bastion" });
  });

  it("steps back to the list an entry was opened from, and replaces an entry opened from elsewhere", async () => {
    const { result } = renderHook(() => useSectionRoute());
    act(() => { result.current.navigateLocation("/snippets"); });
    act(() => { result.current.navigateLocation("/snippets?snippet=one"); });

    act(() => { result.current.navigateLocation("/snippets", { stepBack: true }); });
    await waitFor(() => expect(result.current.location).toEqual({ pathname: "/snippets", search: "" }));
    expect(window.history.state).toMatchObject({ __sshcNavigationPoint: 1 });

    act(() => { result.current.navigateLocation("/config"); });
    act(() => { result.current.navigateLocation("/snippets?snippet=one"); });
    act(() => { result.current.navigateLocation("/snippets", { stepBack: true }); });
    expect(result.current.location).toEqual({ pathname: "/snippets", search: "" });
    expect(window.history.state).toMatchObject({ __sshcNavigationPoint: 3 });
  });

  it("asks the browser to go back only once when the button is pressed again before the page has gone back", async () => {
    const { result } = renderHook(() => useSectionRoute());
    act(() => { result.current.navigateLocation("/snippets"); });
    act(() => { result.current.navigateLocation("/snippets?snippet=one"); });
    // jsdomは続けて頼まれた移動を1つにまとめるが、ブラウザは頼まれた数だけ戻るので、頼んだ数で確かめる。
    const back = vi.spyOn(window.history, "back");
    const go = vi.spyOn(window.history, "go");

    act(() => { result.current.navigateLocation("/snippets", { stepBack: true }); });
    act(() => { result.current.navigateLocation("/snippets", { stepBack: true }); });
    await waitFor(() => expect(result.current.location).toEqual({ pathname: "/snippets", search: "" }));
    expect(back.mock.calls.length + go.mock.calls.length).toBe(1);

    // 戻り終えたあとは、次に開いたものからも戻れる。
    act(() => { result.current.navigateLocation("/snippets?snippet=one"); });
    act(() => { result.current.navigateLocation("/snippets", { stepBack: true }); });
    await waitFor(() => expect(result.current.location).toEqual({ pathname: "/snippets", search: "" }));
  });

  it("goes back for real, without a new entry, once a refused move back is allowed", async () => {
    const { result } = renderHook(() => useSectionRoute());
    act(() => { result.current.navigateLocation("/snippets"); });
    act(() => { result.current.navigateLocation("/snippets?snippet=one"); });
    const blocker = vi.fn(() => false);
    act(() => { result.current.setNavigationBlocker(blocker); });

    act(() => { window.history.back(); });
    await waitFor(() => expect(blocker).toHaveBeenCalledOnce());
    await waitFor(() => expect(window.location.search).toBe("?snippet=one"));

    act(() => { result.current.setNavigationBlocker(null); });
    act(() => { result.current.navigateLocation("/snippets"); });
    await waitFor(() => expect(result.current.location).toEqual({ pathname: "/snippets", search: "" }));
    expect(window.history.state).toMatchObject({ __sshcNavigationPoint: 1 });
  });
});
