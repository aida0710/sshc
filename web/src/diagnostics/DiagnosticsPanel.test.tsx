import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DiagnosticsPanel } from "./DiagnosticsPanel";
import { LanguageProvider } from "../i18n/context";
import type { DiagnosticsApi, ReachabilityResponse } from "../api/diagnostics";

afterEach(() => {
  vi.restoreAllMocks();
});

function buildApi(overrides: Partial<DiagnosticsApi> = {}): DiagnosticsApi {
  return {
    configCheck: vi.fn().mockResolvedValue({
      root: "~/.ssh/config",
      files: [{ path: "~/.ssh/config", editable: true, missing: false, loads: 1, includes: 0 }],
      diagnostics: [],
    }),
    effective: vi.fn().mockResolvedValue({
      alias: "bastion",
      executableDirectives: [],
      values: [{ keyword: "hostname", values: ["203.0.113.10"] }],
      sources: [
        { keyword: "HostName", value: "203.0.113.10", path: "~/.ssh/config", line: 2, condition: "Host bastion", kind: "exact", winner: true },
      ],
      complexities: [],
      route: [],
    }),
    reachability: vi.fn().mockResolvedValue({
      address: "203.0.113.10:22",
      outcome: "reached",
      detail: "",
      // engine の notice は英語の定数で、画面は読まない。
      notice: "Engine notice that the screen does not show.",
    }),
    authentication: vi.fn().mockResolvedValue({
      outcome: "authenticated",
      authenticated: true,
      method: "publickey",
      detail: "",
      truncated: false,
    }),
    ...overrides,
  };
}

const unavoidableProxy = {
  keyword: "ProxyCommand", command: "nc -X connect %h %p", path: "~/.ssh/config", line: 3,
  condition: "Host bastion", onConnect: true, overridable: false,
};

describe("DiagnosticsPanel", () => {
  it("shows the command an authentication test would run and tests only after it is confirmed", async () => {
    const effective = vi.fn().mockResolvedValue({
      alias: "bastion", executableDirectives: [unavoidableProxy], values: [], sources: [], complexities: [], route: [],
    });
    const api = buildApi({ effective });
    render(<LanguageProvider><DiagnosticsPanel api={api} host="bastion" /></LanguageProvider>);

    await userEvent.click(screen.getByRole("button", { name: "Test authentication" }));

    expect(await screen.findByText("nc -X connect %h %p")).toBeInTheDocument();
    expect(api.authentication).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Acknowledge and check authentication" }));
    await waitFor(() => expect(api.authentication).toHaveBeenCalledWith("bastion", true, expect.any(AbortSignal)));
    expect(screen.queryByText("nc -X connect %h %p")).not.toBeInTheDocument();
  });

  it("tests authentication without asking when every command can be turned off", async () => {
    const effective = vi.fn().mockResolvedValue({
      alias: "bastion", executableDirectives: [{ ...unavoidableProxy, overridable: true }],
      values: [], sources: [], complexities: [], route: [],
    });
    const api = buildApi({ effective });
    render(<LanguageProvider><DiagnosticsPanel api={api} host="bastion" /></LanguageProvider>);

    await userEvent.click(screen.getByRole("button", { name: "Test authentication" }));

    await waitFor(() => expect(api.authentication).toHaveBeenCalledWith("bastion", false, expect.any(AbortSignal)));
  });

  it("gives its buttons a height for touch below the desktop width", () => {
    const { container } = render(<DiagnosticsPanel api={buildApi()} />);

    expect(container.firstElementChild).toHaveClass("[&_button]:min-h-10", "md:[&_button]:min-h-0");
  });

  it("runs no check until the user asks for one", async () => {
    const api = buildApi();
    render(<DiagnosticsPanel api={api} />);

    await waitFor(() => expect(api.configCheck).toHaveBeenCalled());
    expect(api.effective).not.toHaveBeenCalled();
    expect(api.reachability).not.toHaveBeenCalled();
    expect(api.authentication).not.toHaveBeenCalled();
  });

  it("offers no check until an alias is typed", async () => {
    const api = buildApi();
    render(<DiagnosticsPanel api={api} />);

    expect(screen.getByRole("button", { name: "Explain" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Check reachability" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Test authentication" })).toBeDisabled();

    await userEvent.type(screen.getByLabelText("Host alias"), "bastion");

    expect(screen.getByRole("button", { name: "Explain" })).toBeEnabled();
  });

  it("suggests saved aliases while still accepting an arbitrary SSH target", async () => {
    render(<DiagnosticsPanel api={buildApi()} hosts={["bastion", "database"]} />);

    const target = screen.getByLabelText("Host alias");
    expect(target).toHaveAttribute("list", "diagnostic-host-options");
    const suggestions = document.querySelectorAll<HTMLOptionElement>("#diagnostic-host-options option");
    expect([...suggestions].map((option) => option.value)).toEqual(["bastion", "database"]);

    await userEvent.type(target, "one-off.example.com");
    expect(target).toHaveValue("one-off.example.com");
    expect(screen.getByRole("button", { name: "Explain" })).toBeEnabled();
  });

  it("clears a standalone result when the typed target changes", async () => {
    const api = buildApi();
    render(<DiagnosticsPanel api={api} hosts={["bastion", "nas"]} />);

    const target = screen.getByLabelText("Host alias");
    await userEvent.type(target, "bastion");
    await userEvent.click(screen.getByRole("button", { name: "Check reachability" }));
    expect(await screen.findByText(/203\.0\.113\.10:22/)).toBeInTheDocument();

    await userEvent.clear(target);
    await userEvent.type(target, "nas");
    expect(screen.queryByText(/203\.0\.113\.10:22/)).not.toBeInTheDocument();
  });

  it("drops a check's result when the typed target changes while the check runs", async () => {
    let answer: (value: ReachabilityResponse) => void = () => undefined;
    const api = buildApi({ reachability: vi.fn(() => new Promise<ReachabilityResponse>((resolve) => { answer = resolve; })) });
    render(<DiagnosticsPanel api={api} hosts={["bastion", "nas"]} />);

    const target = screen.getByLabelText("Host alias");
    await userEvent.type(target, "bastion");
    await userEvent.click(screen.getByRole("button", { name: "Check reachability" }));
    await userEvent.clear(target);
    await userEvent.type(target, "nas");
    await act(async () => answer({ address: "203.0.113.10:22", outcome: "reached", detail: "", notice: "" }));

    expect(screen.queryByText(/203\.0\.113\.10:22/)).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Reachability" })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Check reachability" })).toBeEnabled());
  });

  it("does not report a failure of a check for a target that was replaced while it ran", async () => {
    let fail: (reason: Error) => void = () => undefined;
    const api = buildApi({ reachability: vi.fn(() => new Promise<never>((_, reject) => { fail = reject; })) });
    render(<DiagnosticsPanel api={api} />);

    const target = screen.getByLabelText("Host alias");
    await userEvent.type(target, "bastion");
    await userEvent.click(screen.getByRole("button", { name: "Check reachability" }));
    await userEvent.clear(target);
    await userEvent.type(target, "nas");
    await act(async () => fail(new Error("api_mutation_failed")));

    await waitFor(() => expect(screen.getByRole("button", { name: "Check reachability" })).toBeEnabled());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("names the columns of the sources table", async () => {
    const api = buildApi();
    render(<DiagnosticsPanel api={api} />);

    await userEvent.type(screen.getByLabelText("Host alias"), "bastion");
    await userEvent.click(screen.getByRole("button", { name: "Explain" }));

    expect(await screen.findByRole("columnheader", { name: "Keyword" })).toBeInTheDocument();
    for (const column of ["Value", "Read from", "Under", "State"]) {
      expect(screen.getByRole("columnheader", { name: column })).toBeInTheDocument();
    }
  });

  it("explains an alias and shows where each value came from", async () => {
    const api = buildApi();
    render(<DiagnosticsPanel api={api} />);

    await userEvent.type(screen.getByLabelText("Host alias"), "bastion");
    await userEvent.click(screen.getByRole("button", { name: "Explain" }));

    await waitFor(() => expect(api.effective).toHaveBeenCalledWith("bastion"));
    expect(await screen.findByText("203.0.113.10")).toBeInTheDocument();
    // Once in its column, and once under the value for where the table is too narrow to have that column.
    expect(screen.getAllByText(/~\/\.ssh\/config:2/).length).toBeGreaterThan(0);
  });


  it("接続名の欄でEnterを押すと、接続先に何も送らない設定の解析だけを始め、解析中にもう一度押しても2回目は始めない", async () => {
    const api = buildApi({ effective: vi.fn(() => new Promise<never>(() => undefined)) });
    render(<DiagnosticsPanel api={api} />);

    await userEvent.type(screen.getByLabelText("Host alias"), "r100{Enter}{Enter}");

    expect(api.effective).toHaveBeenCalledExactlyOnceWith("r100");
    expect(screen.getByRole("button", { name: "Checking…" })).toBeVisible();
    expect(api.reachability).not.toHaveBeenCalled();
    expect(api.authentication).not.toHaveBeenCalled();
  });

  it("ほかの検査を待っているあいだは、接続名の欄のEnterで解析を始めない", async () => {
    const api = buildApi({ reachability: vi.fn(() => new Promise<never>(() => undefined)) });
    render(<DiagnosticsPanel api={api} />);
    const target = screen.getByLabelText("Host alias");
    await userEvent.type(target, "r100");
    await userEvent.click(screen.getByRole("button", { name: "Check reachability" }));

    await userEvent.type(target, "{Enter}");

    expect(api.effective).not.toHaveBeenCalled();
  });

  it("says that a reachability check ignored ProxyJump", async () => {
    const api = buildApi();
    render(<DiagnosticsPanel api={api} />);

    await userEvent.type(screen.getByLabelText("Host alias"), "bastion");
    await userEvent.click(screen.getByRole("button", { name: "Check reachability" }));

    expect(await screen.findByText(/ProxyJump, ProxyCommand and any jump-host firewall were not used/)).toBeInTheDocument();
  });

  it("says that a connection with a VPN profile was not dialled and that authentication goes through the VPN", async () => {
    const api = buildApi({
      reachability: vi.fn().mockResolvedValue({
        address: "10.9.9.1:22",
        outcome: "not_checked",
        detail: "",
        notice: "Engine notice that the screen does not show.",
      }),
    });
    render(<DiagnosticsPanel api={api} />);

    await userEvent.type(screen.getByLabelText("Host alias"), "lab");
    await userEvent.click(screen.getByRole("button", { name: "Check reachability" }));

    expect(await screen.findByText("Not checked, because this connection goes through a VPN profile.")).toBeInTheDocument();
    expect(screen.getByText(/The authentication check connects through the VPN\./)).toBeInTheDocument();
    expect(screen.queryByText(/ProxyJump, ProxyCommand and any jump-host firewall/)).not.toBeInTheDocument();
  });

  it.each([
    { outcome: "reached", dot: "bg-live" },
    { outcome: "refused", dot: "bg-notice-ink" },
    { outcome: "timeout", dot: "bg-notice-ink" },
    { outcome: "not_checked", dot: "bg-ink-faint" },
  ])("marks a reachability check that ended as $outcome with $dot", async ({ outcome, dot }) => {
    const api = buildApi({ reachability: vi.fn().mockResolvedValue({ address: "203.0.113.10:22", outcome, detail: "", notice: "" }) });
    render(<DiagnosticsPanel api={api} />);

    await userEvent.type(screen.getByLabelText("Host alias"), "bastion");
    await userEvent.click(screen.getByRole("button", { name: "Check reachability" }));

    expect((await screen.findByRole("heading", { name: "Reachability" })).nextElementSibling).toHaveClass(dot);
  });

  it("says the check results in the screen's language instead of the engine's values", async () => {
    const api = buildApi({
      authentication: vi.fn().mockResolvedValue({
        outcome: "authentication_denied",
        authenticated: false,
        method: "",
        detail: "",
        truncated: false,
      }),
    });
    render(<LanguageProvider initial="ja"><DiagnosticsPanel api={api} /></LanguageProvider>);

    await userEvent.type(screen.getByLabelText("接続名"), "bastion");
    await userEvent.click(screen.getByRole("button", { name: "疎通を確認" }));
    expect(await screen.findByText("到達しました。ポートがTCP接続を受け付けました。")).toBeInTheDocument();
    expect(screen.getByText(/踏み台を経由しないと届かないホストはここで失敗します/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "認証を確認" }));
    expect(await screen.findByText(/認証が拒否されました/)).toBeInTheDocument();
    expect(screen.queryByText("reached")).not.toBeInTheDocument();
    expect(screen.queryByText("authentication_denied")).not.toBeInTheDocument();
    expect(screen.queryByText("Engine notice that the screen does not show.")).not.toBeInTheDocument();
  });

  it("reports a failed check without claiming success", async () => {
    const api = buildApi({
      reachability: vi.fn().mockRejectedValue(new Error("api_mutation_failed")),
    });
    render(<DiagnosticsPanel api={api} />);

    await userEvent.type(screen.getByLabelText("Host alias"), "bastion");
    await userEvent.click(screen.getByRole("button", { name: "Check reachability" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/could not/i);
  });



  it("marks the rules it will not project instead of answering for them", async () => {
    const api = buildApi({
      effective: vi.fn().mockResolvedValue({
        alias: "lab",
        executableDirectives: [],
        sources: [],
        complexities: [
          {
            code: "negated_pattern",
            path: "~/.ssh/config",
            line: 21,
            condition: "Host *,!lab",
            detail: "A negated pattern does not project onto a single host.",
          },
        ],
        route: [],
      }),
    });
    render(<DiagnosticsPanel api={api} />);

    await userEvent.type(screen.getByLabelText("Host alias"), "lab");
    await userEvent.click(screen.getByRole("button", { name: "Explain" }));

    expect(await screen.findByText("This block excludes some hosts with a negated pattern (!).")).toBeInTheDocument();
    expect(screen.getByText(/~\/\.ssh\/config:21/)).toBeInTheDocument();
    expect(screen.getByText(/inside Host \*,!lab/)).toBeInTheDocument();
    expect(screen.queryByText("negated_pattern")).not.toBeInTheDocument();
    expect(screen.queryByText(/does not project onto a single host/)).not.toBeInTheDocument();
  });

  it("説明できない理由が綴りの誤りなら、Includeではなく、その行のキーワードを出す", async () => {
    const api = buildApi({
      effective: vi.fn().mockResolvedValue({
        alias: "pelican", executableDirectives: [], sources: [], route: [],
        complexities: [{ code: "unknown_directive", path: "~/.ssh/config", line: 2, condition: "", detail: "HostNmae" }],
      }),
    });
    render(<LanguageProvider initial="ja"><DiagnosticsPanel api={api} /></LanguageProvider>);

    await userEvent.type(screen.getByLabelText("接続名"), "pelican");
    await userEvent.click(screen.getByRole("button", { name: "設定を解析" }));

    expect(await screen.findByText("解釈できない行（HostNmae）")).toBeInTheDocument();
    expect(screen.getByText("~/.ssh/config:2")).toBeInTheDocument();
    expect(screen.queryByText(/Include/)).not.toBeInTheDocument();
  });

  it("接続ルートは、エンジンの番号と、踏み台を経由して次へ進む向きで出し、アドレスは踏み台のものと分かるように踏み台の名前に添える", async () => {
    const api = buildApi({
      effective: vi.fn().mockResolvedValue({
        alias: "pelican", executableDirectives: [], sources: [], complexities: [],
        route: [{ order: 1, depth: 0, parent: "pelican", hop: "bastion", hostname: "203.0.113.10", user: "ops", port: "2222", complex: false }],
      }),
    });
    render(<LanguageProvider initial="ja"><DiagnosticsPanel api={api} /></LanguageProvider>);

    await userEvent.type(screen.getByLabelText("接続名"), "pelican");
    await userEvent.click(screen.getByRole("button", { name: "設定を解析" }));

    const step = (await screen.findByText("bastion（ops@203.0.113.10:2222）を経由してpelicanへ")).closest("li");
    expect(step).toHaveTextContent(/^1bastion/);
  });

  it("検査の結果が出たあとは、実行中の検査が無いことを伝える", async () => {
    render(<LanguageProvider initial="ja"><DiagnosticsPanel api={buildApi()} /></LanguageProvider>);

    await userEvent.type(screen.getByLabelText("接続名"), "bastion");
    await userEvent.click(screen.getByRole("button", { name: "設定を解析" }));

    expect(await screen.findByText("203.0.113.10")).toBeInTheDocument();
    expect(screen.getByText("実行中の検査はありません。")).toBeInTheDocument();
  });

  it("確かめるコマンドは、記号を付けずコードの字で出す", async () => {
    const api = buildApi({
      effective: vi.fn().mockResolvedValue({
        alias: "bastion", executableDirectives: [], sources: [], route: [],
        complexities: [{ code: "wildcard_pattern", path: "~/.ssh/config", line: 1, condition: "Host *", detail: "" }],
      }),
    });
    render(<LanguageProvider initial="ja"><DiagnosticsPanel api={api} /></LanguageProvider>);

    await userEvent.type(screen.getByLabelText("接続名"), "bastion");
    await userEvent.click(screen.getByRole("button", { name: "設定を解析" }));

    expect((await screen.findByText("ssh -G")).tagName).toBe("CODE");
    expect(screen.queryByText(/`/)).not.toBeInTheDocument();
  });

  it("shows the multi-hop route and marks a hop it did not resolve", async () => {
    const api = buildApi({
      effective: vi.fn().mockResolvedValue({
        alias: "deep",
        executableDirectives: [],
        sources: [],
        complexities: [],
        route: [
          { order: 1, depth: 0, parent: "deep", hop: "edge", hostname: "198.51.100.1", user: "ops", port: "22", complex: false },
          { order: 2, depth: 1, parent: "edge", hop: "inner-*", hostname: "", user: "", port: "", complex: true },
        ],
      }),
    });
    render(<DiagnosticsPanel api={api} />);

    await userEvent.type(screen.getByLabelText("Host alias"), "deep");
    await userEvent.click(screen.getByRole("button", { name: "Explain" }));

    expect(await screen.findByText("Through edge (ops@198.51.100.1:22) to deep")).toBeInTheDocument();
    expect(screen.getByText("Through inner-* to edge")).toBeInTheDocument();
    expect(screen.getByText("The destination of inner-* cannot be determined before connecting.")).toBeInTheDocument();
  });

  it("keeps the lines that lost, because they are the answer to why not", async () => {
    const api = buildApi({
      effective: vi.fn().mockResolvedValue({
        alias: "bastion",
        executableDirectives: [],
        sources: [
          { keyword: "Port", value: "2222", path: "~/.ssh/config", line: 4, condition: "Host bastion", kind: "exact", winner: true },
          { keyword: "Port", value: "22", path: "~/.ssh/config", line: 11, condition: "Host *", kind: "wildcard", winner: false },
        ],
        complexities: [],
        route: [],
      }),
    });
    render(<DiagnosticsPanel api={api} />);

    await userEvent.type(screen.getByLabelText("Host alias"), "bastion");
    await userEvent.click(screen.getByRole("button", { name: "Explain" }));

    const superseded = await screen.findByRole("row", { name: /Host \*/ });
    expect(within(superseded).getByText("22")).toBeInTheDocument();
    expect(within(superseded).getByText("superseded")).toBeInTheDocument();
    expect(within(screen.getByRole("row", { name: /Host bastion/ })).getByText("in effect")).toBeInTheDocument();
  });

  it("shows the configuration diagnostics it already read", async () => {
    const api = buildApi({
      configCheck: vi.fn().mockResolvedValue({
        root: "~/.ssh/config",
        files: [{ path: "~/.ssh/config", editable: true, missing: false, loads: 1, includes: 1 }],
        diagnostics: [
          {
            severity: "error",
            code: "include_cycle",
            path: "~/.ssh/conf.d/10-home.conf",
            line: 3,
            detail: "This file includes itself.",
          },
        ],
      }),
    });
    render(<DiagnosticsPanel api={api} />);

    expect(await screen.findByText(
      "This Include reads a file that is already being read (a loop): This file includes itself. (conf.d/10-home.conf:3)",
    )).toBeInTheDocument();
    expect(screen.queryByText(/include_cycle/)).not.toBeInTheDocument();
  });

  describe("sshコマンドを使用できなくなる誤りがあるとき", () => {
    const configWithTypo = {
      root: "/home/me/.ssh/config",
      files: [
        { path: "/home/me/.ssh/config", editable: true, missing: false, loads: 1, includes: 1 },
        { path: "/home/me/.ssh/conf.d/dunlin.conf", editable: true, missing: false, loads: 1, includes: 0 },
      ],
      diagnostics: [
        { severity: "warning", code: "include_no_match", path: "/home/me/.ssh/config", line: 1, detail: "old/*.conf" },
        { severity: "warning", code: "unknown_directive", path: "/home/me/.ssh/conf.d/dunlin.conf", line: 2, detail: "HostNmae" },
      ],
    };

    it("ページの上に、直す行をエラーとして出す", async () => {
      render(<LanguageProvider initial="ja"><DiagnosticsPanel api={buildApi({ configCheck: vi.fn().mockResolvedValue(configWithTypo) })} /></LanguageProvider>);

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("sshコマンドを使用できません");
      expect(alert).toHaveTextContent("解釈できない行（HostNmae）conf.d/dunlin.conf:2");
      expect(alert).not.toHaveTextContent("old/*.conf");
      expect(screen.getAllByText(/HostNmae/)).toHaveLength(1);
      expect(screen.getByText(/old\/\*\.conf/)).toBeInTheDocument();
    });

    it("そのファイルだけを、設定ファイルの一覧で誤りにする", async () => {
      render(<LanguageProvider initial="ja"><DiagnosticsPanel api={buildApi({ configCheck: vi.fn().mockResolvedValue(configWithTypo) })} /></LanguageProvider>);

      const files = (await screen.findByRole("heading", { name: "設定ファイル" })).closest("section")!;
      const [root, typo] = within(files).getAllByTitle(/^\/home\/me/).map((name) => name.closest("li")!);
      expect(typo).toHaveTextContent("2行目に誤り");
      expect(typo!.querySelector("span")).toHaveClass("bg-danger");
      expect(root).not.toHaveTextContent("誤り");
      expect(root!.querySelector("span")).toHaveClass("bg-live");
    });

    it("行の無い誤りは、行を言わずにそのファイルを誤りにする", async () => {
      const denied = { severity: "error", code: "include_permission_denied", path: "/home/me/.ssh/conf.d/dunlin.conf", line: 0, detail: "open: permission denied" };
      render(<LanguageProvider initial="ja"><DiagnosticsPanel api={buildApi({ configCheck: vi.fn().mockResolvedValue({ ...configWithTypo, diagnostics: [denied] }) })} /></LanguageProvider>);

      expect(await screen.findByRole("alert")).toHaveTextContent("Includeのファイルを開く権限がありません（conf.d/dunlin.conf）");
      const file = screen.getByTitle("/home/me/.ssh/conf.d/dunlin.conf").closest("li")!;
      expect(file.querySelector("span")).toHaveClass("bg-danger");
      expect(file).not.toHaveTextContent("行目");
    });

    it("解析の注意には、上に出した行を繰り返さない", async () => {
      const api = buildApi({
        configCheck: vi.fn().mockResolvedValue(configWithTypo),
        effective: vi.fn().mockResolvedValue({
          alias: "dunlin", executableDirectives: [], sources: [], route: [],
          complexities: [
            { code: "wildcard_pattern", path: "/home/me/.ssh/config", line: 3, condition: "Host *", detail: "" },
            { code: "unknown_directive", path: "/home/me/.ssh/conf.d/dunlin.conf", line: 2, condition: "", detail: "HostNmae" },
          ],
        }),
      });
      render(<LanguageProvider initial="ja"><DiagnosticsPanel api={api} /></LanguageProvider>);
      await screen.findByRole("alert");

      await userEvent.type(screen.getByLabelText("接続名"), "dunlin");
      await userEvent.click(screen.getByRole("button", { name: "設定を解析" }));

      expect(await screen.findByText(/ワイルドカード/)).toBeInTheDocument();
      expect(screen.getAllByText(/HostNmae/)).toHaveLength(1);
    });
  });

  it("lists the configuration files by their path in the SSH folder and keeps the full path in the tooltip", async () => {
    const api = buildApi({
      configCheck: vi.fn().mockResolvedValue({
        root: "/home/demo/.ssh/config",
        files: [
          { path: "/home/demo/.ssh/config", editable: true, missing: false, loads: 1, includes: 1 },
          { path: "/home/demo/.ssh/connections/production/orchid/orchid.conf", editable: true, missing: false, loads: 1, includes: 0 },
        ],
        diagnostics: [],
      }),
    });
    render(<DiagnosticsPanel api={api} />);

    const nested = await screen.findByText("connections/production/orchid/orchid.conf");
    expect(nested).toHaveAttribute("title", "/home/demo/.ssh/connections/production/orchid/orchid.conf");
    expect(screen.getByText("config")).toHaveAttribute("title", "/home/demo/.ssh/config");
  });

  it("diagnoses a fixed host without asking for an alias", async () => {
    const api = buildApi();
    render(<DiagnosticsPanel api={api} host="bastion" />);

    expect(screen.queryByLabelText("Host alias")).not.toBeInTheDocument();
    expect(api.configCheck).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Check reachability" }));

    await waitFor(() => expect(api.reachability).toHaveBeenCalledWith("bastion"));
    expect(await screen.findByText(/203\.0\.113\.10:22/)).toBeInTheDocument();
  });

  it("starts no check of its own when a fixed host is opened", async () => {
    const api = buildApi();
    render(<DiagnosticsPanel api={api} host="bastion" />);

    expect(api.effective).not.toHaveBeenCalled();
    expect(api.reachability).not.toHaveBeenCalled();
    expect(api.authentication).not.toHaveBeenCalled();
  });

  it("drops the previous host's results when the fixed host changes", async () => {
    const api = buildApi();
    const { rerender } = render(<DiagnosticsPanel api={api} host="bastion" />);

    await userEvent.click(screen.getByRole("button", { name: "Check reachability" }));
    expect(await screen.findByText(/203\.0\.113\.10:22/)).toBeInTheDocument();

    rerender(<DiagnosticsPanel api={api} host="nas" />);

    await waitFor(() => expect(screen.queryByText(/203\.0\.113\.10:22/)).not.toBeInTheDocument());
    expect(screen.queryByRole("heading", { name: "Reachability" })).not.toBeInTheDocument();
  });
});
