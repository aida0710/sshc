import { describe, expect, it } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import type { Translate } from "../i18n/context";
import { en } from "../i18n/messages";
import { offlineCoverFor, type EndedCover } from "./offlineCover";
import { endedNoticeText } from "./offlineNoticeText";

const t: Translate = (key, values) => en[key].replace(/\{(\w+)\}/g, (_, name: string) => String(values?.[name] ?? ""));

const session: TerminalSession = {
  id: "a", kind: "ssh", alias: "pelican", workspaceId: "default", title: "pelican", startedAt: "2026-08-14T09:00:00Z", state: "connected", problem: "",
};

function textOf(ended: TerminalSession, reconnectFailed = false) {
  const cover = offlineCoverFor(ended, { phase: "live" }) as EndedCover;
  return endedNoticeText(t, { cover, session: ended, reconnectFailed });
}

function exited(exit: Partial<NonNullable<TerminalSession["exited"]>>, problem = ""): TerminalSession {
  return { ...session, state: "exited", problem, exited: { code: 0, signal: "", at: "2026-08-14T09:30:00Z", ...exit } };
}

describe("the words of the notice over an ended session", () => {
  it("接続先が切ったセッションは、終了コード-1ではなく、切断されたと赤で言う", () => {
    const text = textOf(exited({ code: -1, connectionLost: true }));
    expect(text).toMatchObject({ heading: "Disconnected", detail: undefined, full: undefined, failed: true });
  });

  it("再接続をあきらめた・止めた理由を短く言い、全文はツールチップに残す", () => {
    expect(textOf(exited({ code: 255 }, "reconnect_exhausted"))).toMatchObject({
      heading: "Disconnected", detail: "Could not reconnect",
      full: "The SSH connection was lost and did not come back within the reconnect attempts.",
    });
    expect(textOf(exited({ code: -1 }, "reconnect_stopped"))).toMatchObject({ heading: "Disconnected", detail: "Reconnecting stopped" });
  });

  it("ふつうに終わったセッションは、終了コード0とは言わず、赤くしない", () => {
    expect(textOf(exited({ code: 0 }))).toMatchObject({ heading: "Session ended", detail: undefined, full: undefined, failed: false });
  });

  it("失敗で終わったセッションは、終了コードを言い、赤くする", () => {
    expect(textOf(exited({ code: 3 }))).toMatchObject({ heading: "Session ended", detail: "exited 3", full: "The program exited with status 3.", failed: true });
  });

  it("開いてすぐ終わったセッションは、終了コード0でも赤く言う", () => {
    expect(textOf(exited({ code: 0, at: "2026-08-14T09:00:00.080Z" }))).toMatchObject({ detail: "exited right after opening", failed: true });
  });

  it("開いてすぐ、0以外の終了コードで終わったセッションは、起動直後だったことと終了コードを言い、設定の確認を全文で促す", () => {
    expect(textOf(exited({ code: 1, at: "2026-08-14T09:00:00.080Z" }))).toMatchObject({
      detail: "exited 1 right after opening",
      full: "The program exited with status 1 as soon as it started, so its shell or profile may be misconfigured.",
      failed: true,
    });
  });

  it("終了コードが分からないだけのときは、-1と言わず、見出しだけにする", () => {
    const text = textOf(exited({ code: -1 }));
    expect(text.detail).toBeUndefined();
    expect(JSON.stringify(text)).not.toContain("-1");
  });

  it("何が起きたかまで分かる理由は、狭い画面で見出しを省けると伝え、終了コードだけの理由は見出しと一緒に出す", () => {
    const suffices = (ended: TerminalSession, reconnectFailed = false) => textOf(ended, reconnectFailed).detailSuffices;
    expect(suffices({ ...exited({ code: 255 }, "connect_refused"), state: "exited" })).toBe(true);
    expect(suffices(exited({ code: -1 }, "reconnect_stopped"))).toBe(true);
    expect(suffices(exited({ code: 3 }), true)).toBe(true);
    expect(suffices(exited({ code: 0, at: "2026-08-14T09:00:00.080Z" }))).toBe(true);
    expect(suffices(exited({ code: 143, signal: "TERM" }))).toBe(true);

    expect(suffices(exited({ code: 3 }))).toBe(false);
    expect(suffices(exited({ code: 0 }))).toBe(false);
  });
});
