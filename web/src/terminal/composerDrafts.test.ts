import { describe, expect, it } from "vitest";
import { sessionStorageKeys } from "../ui/browserStorageKeys";
import { composerDraftOf, composerDraftsLimit, forgetAllComposerDrafts, forgetComposerDraftsOfClosedSessions, forgetComposerDraftsPastUndo, keepComposerDraft, nextComposerDraftUndoUntil } from "./composerDrafts";

const here = { runTarget: null, sessionId: "s1" };
const closed = (id: string, undoUntil: number) => ({ id, title: "zsh", undoUntil });

describe("入力欄の書きかけの文", () => {
  it("セッションごとに残り、送って空になると消える", () => {
    keepComposerDraft(here, "調べて");
    keepComposerDraft({ runTarget: null, sessionId: "s2" }, "直して");
    keepComposerDraft(here, "調べてほしい");

    expect(composerDraftOf(here)).toBe("調べてほしい");
    expect(composerDraftOf({ runTarget: null, sessionId: "s2" })).toBe("直して");

    keepComposerDraft(here, "");
    expect(composerDraftOf(here)).toBe("");
    expect(composerDraftOf({ runTarget: null, sessionId: "s2" })).toBe("直して");
  });

  it("別のマシンの同じIDのセッションとは混ざらない", () => {
    keepComposerDraft(here, "このマシンの文");
    keepComposerDraft({ runTarget: "mirage", sessionId: "s1" }, "mirageの文");

    expect(composerDraftOf(here)).toBe("このマシンの文");
    expect(composerDraftOf({ runTarget: "mirage", sessionId: "s1" })).toBe("mirageの文");
    expect(composerDraftOf({ runTarget: "pelican", sessionId: "s1" })).toBe("");
  });

  it("1つも無くなると、ブラウザに何も残さない", () => {
    keepComposerDraft(here, "調べて");
    keepComposerDraft(here, "");

    expect(sessionStorage.getItem(sessionStorageKeys.composerDrafts)).toBeNull();
  });

  it("上限を超えると、最後に書いてから時間のたったものから消える", () => {
    const third = Math.floor(composerDraftsLimit / 3);
    keepComposerDraft({ runTarget: null, sessionId: "old" }, "a".repeat(third));
    keepComposerDraft({ runTarget: null, sessionId: "middle" }, "b".repeat(third));
    keepComposerDraft({ runTarget: null, sessionId: "new" }, "c".repeat(third));
    keepComposerDraft({ runTarget: null, sessionId: "old" }, "a".repeat(third));
    keepComposerDraft(here, "d".repeat(third));

    expect(composerDraftOf({ runTarget: null, sessionId: "middle" })).toBe("");
    expect(composerDraftOf({ runTarget: null, sessionId: "new" })).toHaveLength(third);
    expect(composerDraftOf({ runTarget: null, sessionId: "old" })).toHaveLength(third);
    expect(composerDraftOf(here)).toHaveLength(third);
  });

  it("1つで上限を超える文は残さず、ほかのセッションの文は消さない", () => {
    keepComposerDraft({ runTarget: null, sessionId: "s2" }, "直して");
    keepComposerDraft(here, "a");
    keepComposerDraft(here, "a".repeat(composerDraftsLimit + 1));

    expect(composerDraftOf(here)).toBe("");
    expect(composerDraftOf({ runTarget: null, sessionId: "s2" })).toBe("直して");
  });

  it("取り消せない閉じ方をしたセッションの文は消え、ほかのマシンのセッションの文は残る", () => {
    keepComposerDraft(here, "閉じる");
    keepComposerDraft({ runTarget: null, sessionId: "s2" }, "開いている");
    keepComposerDraft({ runTarget: "mirage", sessionId: "s1" }, "mirageの文");

    forgetComposerDraftsOfClosedSessions({ runTarget: null, openSessionIds: ["s2"], closed: [] });

    expect(composerDraftOf(here)).toBe("");
    expect(composerDraftOf({ runTarget: null, sessionId: "s2" })).toBe("開いている");
    expect(composerDraftOf({ runTarget: "mirage", sessionId: "s1" })).toBe("mirageの文");
  });

  it("閉じたセッションの文は、取り消せる時刻までは残り、その時刻に消える", () => {
    keepComposerDraft(here, "先に閉じる");
    keepComposerDraft({ runTarget: null, sessionId: "s2" }, "あとで閉じる");
    forgetComposerDraftsOfClosedSessions({ runTarget: null, openSessionIds: [], closed: [closed("s2", 2_000), closed("s1", 1_000)] });
    expect(nextComposerDraftUndoUntil()).toBe(1_000);

    forgetComposerDraftsPastUndo(999);
    expect(composerDraftOf(here)).toBe("先に閉じる");

    forgetComposerDraftsPastUndo(1_000);
    expect(composerDraftOf(here)).toBe("");
    expect(composerDraftOf({ runTarget: null, sessionId: "s2" })).toBe("あとで閉じる");
    expect(nextComposerDraftUndoUntil()).toBe(2_000);
  });

  it("取り消して戻したセッションの文は、取り消せた時刻を過ぎても残る", () => {
    keepComposerDraft(here, "続きを打つ");
    forgetComposerDraftsOfClosedSessions({ runTarget: null, openSessionIds: [], closed: [closed("s1", 1_000)] });

    forgetComposerDraftsOfClosedSessions({ runTarget: null, openSessionIds: ["s1"], closed: [] });
    forgetComposerDraftsPastUndo(5_000);

    expect(composerDraftOf(here)).toBe("続きを打つ");
    expect(nextComposerDraftUndoUntil()).toBeNull();
  });

  it("まとめて消すと、どのマシンの文も残らない", () => {
    keepComposerDraft(here, "調べて");
    keepComposerDraft({ runTarget: "mirage", sessionId: "s1" }, "mirageの文");

    forgetAllComposerDrafts();

    expect(sessionStorage.getItem(sessionStorageKeys.composerDrafts)).toBeNull();
  });

  it("保存した中身が読めなければ、無いものとして扱う", () => {
    sessionStorage.setItem(sessionStorageKeys.composerDrafts, '{"broken":');
    expect(composerDraftOf(here)).toBe("");
    sessionStorage.setItem(sessionStorageKeys.composerDrafts, '[{"sessionId":1}]');
    expect(composerDraftOf(here)).toBe("");

    keepComposerDraft(here, "調べて");
    expect(composerDraftOf(here)).toBe("調べて");
  });
});
