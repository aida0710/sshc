import { describe, expect, it } from "vitest";
import {
  emptySessionHistory,
  historyStep,
  isClosedSession,
  maxSessionHistoryPlaces,
  withIndex,
  withVisit,
  type KnownSessions,
  type SessionHistory,
  type SessionPlace,
} from "./sessionHistory";

const nothingGone = () => false;
const here = (sessionId: string): SessionPlace => ({ runTarget: null, sessionId });
const on = (runTarget: string, sessionId: string): SessionPlace => ({ runTarget, sessionId });

function visitAll(places: readonly SessionPlace[]): SessionHistory {
  return places.reduce((history, place) => withVisit(history, place, nothingGone), emptySessionHistory);
}

describe("withVisit", () => {
  it("見たセッションを順に積み、最後に見たものが今の位置になる", () => {
    const history = visitAll([here("r100"), on("pelican", "mirage"), here("dunlin")]);
    expect(history).toEqual({ places: [here("r100"), on("pelican", "mirage"), here("dunlin")], index: 2 });
  });

  it("今いるセッションをもう一度見ても、履歴は変わらない", () => {
    const history = visitAll([here("r100")]);
    expect(withVisit(history, here("r100"), nothingGone)).toBe(history);
  });

  it("戻ったところで別のセッションを見ると、進む側の履歴は消える", () => {
    const back = withIndex(visitAll([here("r100"), here("mirage"), here("dunlin")]), 0);
    expect(withVisit(back, here("pelican"), nothingGone)).toEqual({ places: [here("r100"), here("pelican")], index: 1 });
  });

  it("閉じたセッションを除き、除いたあとに同じセッションが続けば1つにまとめる", () => {
    const history = visitAll([here("r100"), here("mirage"), here("dunlin")]);
    const mirageClosed = (place: SessionPlace) => place.sessionId === "mirage" || place.sessionId === "dunlin";
    expect(withVisit(history, here("r100"), mirageClosed)).toEqual({ places: [here("r100")], index: 0 });
  });

  it("覚えておく数を超えたら、古いほうから捨てる", () => {
    const places = Array.from({ length: maxSessionHistoryPlaces + 2 }, (_, index) => here(`r${index}`));
    const history = visitAll(places);
    expect(history.places).toHaveLength(maxSessionHistoryPlaces);
    expect(history.places[0]).toEqual(here("r2"));
    expect(history.index).toBe(maxSessionHistoryPlaces - 1);
  });
});

describe("historyStep", () => {
  const history = visitAll([here("r100"), on("pelican", "mirage"), here("dunlin")]);

  it("戻る先はひとつ前、進む先はひとつ後ろで、端の先は無い", () => {
    expect(historyStep(history, "back", nothingGone)).toEqual({ index: 1, place: on("pelican", "mirage") });
    expect(historyStep(history, "forward", nothingGone)).toBeNull();
    expect(historyStep(withIndex(history, 0), "back", nothingGone)).toBeNull();
    expect(historyStep(withIndex(history, 0), "forward", nothingGone)).toEqual({ index: 1, place: on("pelican", "mirage") });
  });

  it("閉じたセッションを飛ばす", () => {
    const mirageClosed = (place: SessionPlace) => place.sessionId === "mirage";
    expect(historyStep(history, "back", mirageClosed)).toEqual({ index: 0, place: here("r100") });
  });

  it("閉じたセッションを挟んで今と同じセッションが並んでいたら、それも飛ばす", () => {
    const repeated = visitAll([here("r100"), here("dunlin"), here("mirage"), here("dunlin")]);
    const mirageClosed = (place: SessionPlace) => place.sessionId === "mirage";
    expect(historyStep(repeated, "back", mirageClosed)).toEqual({ index: 0, place: here("r100") });
  });
});

describe("isClosedSession", () => {
  const known: KnownSessions = {
    engines: ["pelican", "dunlin"],
    shown: { runTarget: null, sessionIds: new Set(["r100"]), listed: true },
    others: new Map([["pelican", new Set(["mirage"])]]),
  };

  it("出しているエンジンの一覧に無いセッションは閉じている", () => {
    expect(isClosedSession(here("r100"), known)).toBe(false);
    expect(isClosedSession(here("mirage"), known)).toBe(true);
  });

  it("一覧を断ったエンジンのセッションは、閉じたとは言えない", () => {
    expect(isClosedSession(here("mirage"), { ...known, shown: { ...known.shown, listed: false } })).toBe(false);
  });

  it("ほかのエンジンは読んでいる一覧で決め、読んでいないエンジンのセッションは閉じたとは言えない", () => {
    expect(isClosedSession(on("pelican", "mirage"), known)).toBe(false);
    expect(isClosedSession(on("pelican", "r100"), known)).toBe(true);
    expect(isClosedSession(on("dunlin", "r100"), known)).toBe(false);
  });

  it("外したリモートセッションのセッションは閉じている", () => {
    expect(isClosedSession(on("mirage", "r100"), known)).toBe(true);
    expect(isClosedSession(on("mirage", "r100"), { ...known, engines: null })).toBe(false);
  });
});
