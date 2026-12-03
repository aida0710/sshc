import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ConversationEntry, ConversationToolCall } from "./conversationBlocks";
import type { ConversationHistory } from "./conversationHistory";
import { ConversationImageLoaderContext } from "./ConversationImages";
import { ConversationPanel, type ConversationActions } from "./ConversationPanel";

const call = (name: string, more: Partial<ConversationToolCall> = {}): ConversationToolCall => ({ name, summary: "", detail: "", detailKind: "plain", output: "", state: "finished", ...more });

function conversationOf(entries: ConversationEntry[], more: Partial<ConversationHistory> = {}): ConversationHistory {
  return { revision: "r1", earlier: false, cursor: undefined, entries, queued: [], ...more };
}

function actions(more: Partial<ConversationActions> = {}): ConversationActions {
  return {
    text: "", setText: vi.fn(), sendable: true, placeholder: undefined, submit: vi.fn(), sendCommand: vi.fn(), stop: vi.fn(), allow: vi.fn(), deny: vi.fn(), chooseOption: vi.fn(), showTerminal: vi.fn(), ...more,
  };
}

function renderPanel(conversation: ConversationHistory, { programStatus, mobile = false, given = actions() }: {
  programStatus?: { state: "working" | "blocked" | "idle"; kind?: "permission" | "question"; message?: string; version: number };
  mobile?: boolean;
  given?: ConversationActions;
} = {}) {
  const onLoadEarlier = vi.fn();
  render(<ConversationPanel conversation={conversation} loadingEarlier={false} onLoadEarlier={onLoadEarlier} programStatus={programStatus} mobile={mobile} enterSends actions={given} />);
  return Object.assign(given, { onLoadEarlier });
}

describe("ConversationPanel", () => {
  it("スマホでは、続けて呼んだ道具を1行にまとめ、押すと呼び出しを出す", async () => {
    renderPanel(conversationOf([
      { id: "t1", kind: "tool", tool: call("Grep", { summary: "sortEntries" }) },
      { id: "t2", kind: "tool", tool: call("Bash", { summary: "make test", state: "errored" }) },
    ]), { mobile: true });
    expect(screen.queryByText("sortEntries")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Ran 2 tools (1 failed)" }));
    expect(screen.getByText("sortEntries")).toBeInTheDocument();
    expect(screen.getByText("make test")).toBeInTheDocument();
  });

  it("許可を待つ呼び出しは、カードで許可と拒否を選べる", async () => {
    const given = renderPanel(conversationOf([
      { id: "t1", kind: "tool", tool: call("Bash", { summary: "git push origin main", state: "pending" }) },
    ]), { programStatus: { state: "blocked", kind: "permission", version: 1 } });
    expect(screen.getByText("Allow Bash to run?")).toBeInTheDocument();
    // 待っている呼び出しは、カードだけが言う。
    expect(screen.getAllByText("git push origin main")).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(given.allow).toHaveBeenCalledOnce();
    await userEvent.click(screen.getByRole("button", { name: "Deny" }));
    expect(given.deny).toHaveBeenCalledOnce();
  });

  it("どの呼び出しの許可かを記録から決められないときは、Claude Code が報告した文を出して答えさせる", async () => {
    const given = renderPanel(conversationOf([
      { id: "t1", kind: "tool", tool: call("Bash", { summary: "make test", state: "pending" }) },
      { id: "t2", kind: "tool", tool: call("Write", { summary: "/work/pelican/notes.md", state: "pending" }) },
    ]), { programStatus: { state: "blocked", kind: "permission", message: "approve Bash: make test", version: 1 } });
    expect(screen.getByText("approve Bash: make test")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(given.allow).toHaveBeenCalledOnce();
  });

  it("何の許可かが分からないときは、ターミナルで答えるよう案内する", () => {
    renderPanel(conversationOf([{ id: "t1", kind: "tool", tool: call("Agent", { summary: "調べる", state: "pending" }) }]), { programStatus: { state: "blocked", kind: "permission", version: 1 } });
    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
    expect(screen.getByRole("button", { name: "Answer in the terminal" })).toBeInTheDocument();
  });

  it("選択肢が1つの問いは、選択肢を押して答える", async () => {
    const given = renderPanel(conversationOf([
      { id: "t1", kind: "tool", tool: call("AskUserQuestion", { state: "pending", question: { text: "どこまで直しますか？", options: ["ローカルだけ", "両方"] } }) },
    ]), { programStatus: { state: "blocked", kind: "question", version: 1 } });
    await userEvent.click(screen.getByRole("button", { name: /両方/ }));
    expect(given.chooseOption).toHaveBeenCalledWith(1);
  });

  it("ここで答えられない問いは、ターミナルで答えるよう案内する", async () => {
    const given = renderPanel(conversationOf([{ id: "a1", kind: "reply", text: "確認します" }]), { programStatus: { state: "blocked", kind: "question", version: 1 } });
    expect(screen.getByText("Claude Code is waiting for an answer.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Answer in the terminal" }));
    expect(given.showTerminal).toHaveBeenCalledOnce();
  });

  it("許可を待っているあいだは、入力欄から送らず、コマンドの候補も出さない", async () => {
    const given = renderPanel(conversationOf([
      { id: "t1", kind: "tool", tool: call("Bash", { summary: "git push origin main", state: "pending" }) },
    ]), { programStatus: { state: "blocked", kind: "permission", version: 1 }, given: actions({ text: "/c" }) });
    expect(screen.queryByRole("listbox", { name: "Commands" })).toBeNull();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    await userEvent.type(screen.getByRole("textbox", { name: "Text to send to Claude Code" }), "{Enter}");
    expect(given.submit).not.toHaveBeenCalled();
  });

  it("問いを待っているあいだは、入力欄の文を答えとして送れる", async () => {
    const given = renderPanel(conversationOf([{ id: "a1", kind: "reply", text: "確認します" }]), { programStatus: { state: "blocked", kind: "question", version: 1 }, given: actions({ text: "どちらでもない" }) });
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(given.submit).toHaveBeenCalledOnce();
  });

  it("作業中は止めるボタンを出し、文を打つと送信に戻る", async () => {
    const working = { state: "working" as const, version: 1 };
    const given = renderPanel(conversationOf([]), { programStatus: working });
    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(given.stop).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
  });

  it("/ を打つとコマンドの候補が出て、選ぶと送る", async () => {
    const given = renderPanel(conversationOf([]), { given: actions({ text: "/com" }) });
    const commands = screen.getByRole("listbox", { name: "Commands" });
    await userEvent.click(within(commands).getByRole("option", { name: /\/compact/ }));
    expect(given.sendCommand).toHaveBeenCalledWith("/compact", expect.objectContaining({ opensMenu: false }));
  });

  it("前の発言が記録にあれば、読み込むボタンを出す", async () => {
    const given = renderPanel(conversationOf([{ id: "a1", kind: "reply", text: "続きです" }], { earlier: true, cursor: "4096" }));
    await userEvent.click(screen.getByRole("button", { name: "Load earlier messages" }));
    expect(given.onLoadEarlier).toHaveBeenCalledOnce();
  });

  it("順番を待っている発言を、会話の終わりに出す", () => {
    renderPanel(conversationOf([{ id: "a1", kind: "reply", text: "確認します" }], { queued: ["テストも足して"] }), { programStatus: { state: "working", version: 1 } });
    expect(screen.getByText("テストも足して")).toBeInTheDocument();
    expect(screen.getByText("Queued")).toBeInTheDocument();
  });

  it("順番待ちがあるあいだは、作業を止めて今すぐ送れる", async () => {
    const given = renderPanel(conversationOf([{ id: "a1", kind: "reply", text: "確認します" }], { queued: ["テストも足して"] }), { programStatus: { state: "working", version: 1 } });
    await userEvent.click(screen.getByRole("button", { name: "Stop the work and send now" }));
    expect(given.stop).toHaveBeenCalledOnce();
  });

  it("発言に付けた画像を出し、押すと大きく出す", async () => {
    const loadImage = vi.fn(async () => "data:image/png;base64,AAAA");
    render(
      <ConversationImageLoaderContext.Provider value={loadImage}>
        <ConversationPanel conversation={conversationOf([{ id: "u1", kind: "prompt", text: "この画面を直して", images: [{ id: "120-1", mediaType: "image/png" }] }])}
          loadingEarlier={false} onLoadEarlier={vi.fn()} programStatus={undefined} mobile={false} enterSends actions={actions()} />
      </ConversationImageLoaderContext.Provider>,
    );
    const image = await screen.findByRole("img", { name: "Image" });
    expect(image).toHaveAttribute("src", "data:image/png;base64,AAAA");
    expect(loadImage).toHaveBeenCalledWith("120-1");
    await userEvent.click(screen.getByRole("button", { name: "Show the image larger" }));
    expect(screen.getByRole("button", { name: "Show the image smaller" })).toBeInTheDocument();
  });

  it("道具の結果の画像は、呼び出しを開いたときにだけ取りに行く", async () => {
    const loadImage = vi.fn(async () => "data:image/png;base64,AAAA");
    render(
      <ConversationImageLoaderContext.Provider value={loadImage}>
        <ConversationPanel conversation={conversationOf([{ id: "t1", kind: "tool", tool: call("Read", { summary: "/work/pelican/shot.png" }), images: [{ id: "300-0-0", mediaType: "image/png" }] }])}
          loadingEarlier={false} onLoadEarlier={vi.fn()} programStatus={undefined} mobile={false} enterSends actions={actions()} />
      </ConversationImageLoaderContext.Provider>,
    );
    expect(loadImage).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: /Read/ }));
    expect(await screen.findByRole("img", { name: "Image" })).toBeInTheDocument();
  });
});
