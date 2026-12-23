import { describe, expect, it } from "vitest";
import { sessionStorageKeys } from "../ui/browserStorageKeys";
import { composerDraftOf, composerDraftsLimit, forgetAllComposerDrafts, forgetComposerDraftsOfClosedSessions, keepComposerDraft } from "./composerDrafts";

const here = { runTarget: null, sessionId: "s1" };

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

  it("閉じたセッションの文は消え、ほかのマシンのセッションの文は残る", () => {
    keepComposerDraft(here, "閉じる");
    keepComposerDraft({ runTarget: null, sessionId: "s2" }, "開いている");
    keepComposerDraft({ runTarget: "mirage", sessionId: "s1" }, "mirageの文");

    forgetComposerDraftsOfClosedSessions({ runTarget: null, openSessionIds: ["s2"] });

    expect(composerDraftOf(here)).toBe("");
    expect(composerDraftOf({ runTarget: null, sessionId: "s2" })).toBe("開いている");
    expect(composerDraftOf({ runTarget: "mirage", sessionId: "s1" })).toBe("mirageの文");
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
