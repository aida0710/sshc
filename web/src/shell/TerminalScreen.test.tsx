import { useEffect, useState } from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import type { RemoteEnginesApi } from "../api/remoteEngines";
import { readRunTargetCompatibility } from "../api/runTargetCompatibility";
import type { TerminalSettings } from "../api/settings";
import type { TerminalSession, TerminalSessionsApi } from "../api/terminalSessions";
import { useTranslate } from "../i18n/context";
import { useTerminalSessions } from "../terminal/sessions";
import { useSplitView } from "../splitView/useSplitView";
import type { RunTargetsState } from "../terminal/useRunTargets";
import { engineActionLog } from "../testing/engineActionLog";
import type { KeptTerminals } from "../terminal/keptTerminals";
import type { Resolved } from "../terminal/appearance";
import type { ResolvedTerminalSettings } from "../terminal/resolvedTerminalSettings";
import { SessionNumber } from "../terminal/SessionNumber";
import { TerminalScreen } from "./TerminalScreen";

// 互換の番号は、このマシンのエンジンに尋ねる。テストでは答えを決めておく。
vi.mock("../api/runTargetCompatibility", () => ({ readRunTargetCompatibility: vi.fn() }));
// ターミナルの描画（xterm.js）は jsdom では動かない。どのセッションが画面に出たかと、その番号だけを見る。
vi.mock("../terminal/TerminalView", () => ({
  TerminalView: (given: DrawnTerminal) => {
    drawnTerminals.set(given.session.title, given);
    return <section aria-label={`Terminal for ${given.session.title}`}><SessionNumber session={given.session} /></section>;
  },
}));
type DrawnTerminal = { session: TerminalSession; settings: ResolvedTerminalSettings; appearance: Resolved };
// drawnTerminals は、セッションの名前ごとに、ターミナルが最後に受け取った設定と見た目を持つ。
const drawnTerminals = new Map<string, DrawnTerminal>();

const emptyList = { sessions: [], maxSessions: 50 };
const nothingChosen: TerminalSettings = { appearance: { palette: "", font: "", background: "" } };

function sessionsApi(terminalSessions: TerminalSessionsApi["terminalSessions"]): TerminalSessionsApi {
  return {
    terminalSessions,
    openTerminalSession: vi.fn(),
    reconnectTerminalSession: vi.fn(),
    stopTerminalReconnect: vi.fn(),
    setTerminalSessionTitle: vi.fn(),
    moveTerminalSession: vi.fn(),
    terminalStreamTicket: vi.fn(),
    streamPath: vi.fn(),
    terminalSessionDirectory: vi.fn(),
  } as unknown as TerminalSessionsApi;
}

function enginesApi(overrides: Partial<RemoteEnginesApi> = {}): RemoteEnginesApi {
  return {
    list: vi.fn(), add: vi.fn(), remove: vi.fn(),
    status: vi.fn(async () => ({ version: "v0.54.0", vault: true, unlocked: false, passwordless: false, sessions: 0 })),
    control: vi.fn(async () => ({ generation: 1 })),
    actionLog: vi.fn(async () => engineActionLog()),
    unlockVault: vi.fn(async () => undefined),
    ...overrides,
  };
}

function runTargets(selected: string | null, api = enginesApi()): RunTargetsState {
  return {
    engines: ["r100"], listed: true, selected, problem: null, dismissProblem: vi.fn(), retryProblem: vi.fn(async () => undefined), adding: null,
    select: vi.fn(), add: vi.fn(async () => true), remove: vi.fn(async () => undefined), readAgain: vi.fn(),
    api, localVersion: "v0.54.0",
    vaultUnlock: { unlockFor: null, revision: 0, ask: vi.fn(), close: vi.fn(), unlocked: vi.fn() },
    engineInfo: { openFor: null, ask: vi.fn(), close: vi.fn() },
    unread: new Set(),
    others: [],
  };
}

function Screen({ api, targets, connectedEngines = new Set(), hostSettingsRead = true, selectedSessionId = null, settings = nothingChosen }: {
  api: TerminalSessionsApi;
  targets: RunTargetsState;
  connectedEngines?: ReadonlySet<string>;
  hostSettingsRead?: boolean;
  selectedSessionId?: string | null;
  settings?: TerminalSettings;
}) {
  const t = useTranslate();
  const terminalSessions = useTerminalSessions(api, t);
  const splitView = useSplitView({ sessions: terminalSessions.sessions, runTarget: targets.selected });
  const [kept] = useState<KeptTerminals>(() => new Map());
  const { selectSession } = splitView;
  useEffect(() => { selectSession(selectedSessionId); }, [selectSession, selectedSessionId]);
  return (
    <TerminalScreen
      visible
      terminalSessions={terminalSessions}
      activeSessionId={selectedSessionId}
      jumpingTo={null}
      kept={kept}
      showings={0}
      overviewEntries={[]}
      onShowSession={vi.fn()}
      splitView={splitView}
      settings={settings}
      hostAppearance={new Map()}
      hostVPN={new Map()}
      hostSettingsRead={hostSettingsRead}
      api={api}
      runTargets={targets}
      runTargetLink={{ phase: "ready", refusal: null, connectedEngines }}
      onOpenRemotePath={vi.fn()}
      onOpenSnippet={vi.fn()}
      onOSC52Change={vi.fn(async () => undefined)}
      onOpenVault={openVault}
      onOpenThisMachineUpdate={openThisMachineUpdate}
    />
  );
}

// openThisMachineUpdate は、パネルが「このマシンの更新」を開くよう頼んだことを数える。
const openThisMachineUpdate = vi.fn();
// openVault は、パネルが選んでいるエンジンの Vault の画面を開くよう頼んだことを数える。
const openVault = vi.fn();

// incompatible は、互換の番号が違うと断られたこと。remote と thisMachine は、それぞれの番号。
function incompatible(remoteVersion: string, compatibility: { thisMachine: number; remote: number }) {
  return new ApiError("remote_engine_incompatible", 409, {
    code: "remote_engine_incompatible", message: "request rejected", detail: remoteVersion, runTargetCompatibility: compatibility,
  });
}

function refusal(code: string, reason?: string, detail?: string) {
  return new ApiError(code, 502, {
    code, message: "request rejected",
    ...(reason === undefined ? {} : { reason }),
    ...(detail === undefined ? {} : { detail }),
  });
}

async function renderRefused(error: ApiError, targets = runTargets("r100")) {
  const terminalSessions = vi.fn().mockRejectedValue(error);
  render(<Screen api={sessionsApi(terminalSessions)} targets={targets} />);
  const panel = await screen.findByRole("region");
  return { panel, terminalSessions, targets };
}

// buttonNames は、パネルの操作のボタンの名前。接続先で打つコマンドのコピーのボタンは数えない。
function buttonNames(panel: HTMLElement): string[] {
  return within(panel).getAllByRole("button")
    .filter((button) => !(button.getAttribute("aria-label") ?? "").startsWith("Copy "))
    .map((button) => button.textContent ?? "");
}

beforeEach(() => {
  vi.mocked(readRunTargetCompatibility).mockResolvedValue({ current: 5 });
  openThisMachineUpdate.mockClear();
  openVault.mockClear();
});
afterEach(() => { vi.restoreAllMocks(); });

describe("TerminalScreen while the run target refuses its session list", () => {
  // it.each は表の行を位置引数に分けて渡し、4列の表では引数が4つになる。行を1つの引数で受け取る it.for にする。
  it.for([
    ["remote_engine_unreachable", undefined, "Could not connect to r100",
      "The remote sshc engine cannot be reached. Reconnect, or switch back to localhost."],
    ["remote_engine_not_running", undefined, "The sshc engine on r100 is not running", "Run one of these on that host:"],
    ["remote_engine_connect_failed", "host_key_unknown", "Could not connect to r100 over SSH",
      "The host key of r100 has not been confirmed. Connect to r100 once from a terminal first."],
    ["remote_engine_connect_failed", "host_key_changed", "Could not connect to r100 over SSH",
      "The host key of r100 changed. Find out why, then remove the old key in Known Hosts before connecting again."],
    ["remote_engine_connect_failed", "host_key_revoked", "Could not connect to r100 over SSH",
      "The host key of r100 is marked as revoked, so sshc does not connect to it."],
    ["remote_engine_connect_failed", undefined, "Could not connect to r100 over SSH", null],
  ] as const)("shows %s (%s) with its heading, reason and actions", async ([code, reason, heading, text]) => {
    const { panel } = await renderRefused(refusal(code, reason));
    expect(panel).toHaveAccessibleName(heading);
    expect(within(panel).getByRole("heading", { name: heading })).toBeInTheDocument();
    if (text !== null) expect(within(panel).getByText(text)).toBeInTheDocument();
    expect(buttonNames(panel)).toEqual(["Reconnect now", "Switch back to localhost", "Details", "Engine information…"]);
    expect(within(panel).getByText("Tries again in 2 s")).toBeInTheDocument();
    expect(panel.querySelector("time")).not.toBeNull();
  });

  it("lists the commands that start a stopped engine, each with its own copy button", async () => {
    const { panel } = await renderRefused(refusal("remote_engine_not_running"));
    expect(within(panel).getByRole("button", { name: "Copy sshc service install" })).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Copy sshc open" })).toBeInTheDocument();
  });

  it("is not a dialog, so the rest of the page stays usable", async () => {
    await renderRefused(refusal("remote_engine_unreachable"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("reads the list again on Reconnect now and goes away once the engine answers", async () => {
    const user = userEvent.setup();
    const terminalSessions = vi.fn().mockRejectedValueOnce(refusal("remote_engine_unreachable")).mockResolvedValue(emptyList);
    render(<Screen api={sessionsApi(terminalSessions)} targets={runTargets("r100")} />);
    const panel = await screen.findByRole("region");
    await user.click(within(panel).getByRole("button", { name: "Reconnect now" }));
    expect(terminalSessions).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(screen.queryByRole("region")).not.toBeInTheDocument());
  });

  it("cannot be pressed again while the list is being read", async () => {
    const user = userEvent.setup();
    let answer: (value: typeof emptyList) => void = () => undefined;
    const terminalSessions = vi.fn()
      .mockRejectedValueOnce(refusal("remote_engine_unreachable"))
      .mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    render(<Screen api={sessionsApi(terminalSessions)} targets={runTargets("r100")} />);
    const panel = await screen.findByRole("region");
    const reconnect = within(panel).getByRole("button", { name: "Reconnect now" });
    await user.click(reconnect);
    expect(reconnect).toHaveAttribute("aria-disabled", "true");
    expect(reconnect).toHaveAttribute("aria-busy", "true");
    answer(emptyList);
    await waitFor(() => expect(screen.queryByRole("region")).not.toBeInTheDocument());
  });

  it("shows the error code and reason under Details", async () => {
    const user = userEvent.setup();
    const { panel } = await renderRefused(refusal("remote_engine_connect_failed", "host_key_unknown", "dial tcp: i/o timeout"));
    const details = within(panel).getByRole("button", { name: "Details" });
    expect(details).toHaveAttribute("aria-expanded", "false");
    await user.click(details);
    expect(details).toHaveAttribute("aria-expanded", "true");
    expect(within(panel).getByText("remote_engine_connect_failed (host_key_unknown)")).toBeInTheDocument();
    expect(within(panel).getByText("dial tcp: i/o timeout")).toBeInTheDocument();
  });

  it("unlocks a locked Vault in the panel itself", async () => {
    const user = userEvent.setup();
    const api = enginesApi();
    const { panel, targets } = await renderRefused(refusal("remote_engine_vault_locked"), runTargets("r100", api));
    expect(panel).toHaveAccessibleName("The vault on r100 is locked");
    const password = await within(panel).findByLabelText("Vault password for r100");
    expect(password).not.toHaveFocus();
    await user.type(password, "secret");
    await user.click(within(panel).getByRole("button", { name: "Unlock" }));
    expect(api.unlockVault).toHaveBeenCalledWith("r100", "secret");
    expect(targets.vaultUnlock.unlocked).toHaveBeenCalled();
    expect(targets.vaultUnlock.ask).not.toHaveBeenCalled();
  });

  it("says the engine has no Vault yet and opens its Vault page instead of asking for a password", async () => {
    const user = userEvent.setup();
    const api = enginesApi();
    const { panel } = await renderRefused(refusal("remote_engine_vault_missing"), runTargets("r100", api));
    expect(panel).toHaveAccessibleName("r100 has no vault");
    expect(within(panel).getByText("To use the terminals of the engine on r100, create its vault first in Vault.")).toBeInTheDocument();
    expect(within(panel).queryByLabelText("Vault password for r100")).not.toBeInTheDocument();
    expect(buttonNames(panel)).toEqual(["Open Vault", "Switch back to localhost", "Details", "Engine information…"]);
    await user.click(within(panel).getByRole("button", { name: "Open Vault" }));
    expect(openVault).toHaveBeenCalledOnce();
    expect(api.status).not.toHaveBeenCalled();
  });

  it("says in the panel when the Vault password is wrong", async () => {
    const user = userEvent.setup();
    const api = enginesApi({ unlockVault: vi.fn().mockRejectedValue(refusal("remote_engine_wrong_passphrase")) });
    const { panel, targets } = await renderRefused(refusal("remote_engine_vault_locked"), runTargets("r100", api));
    await user.type(await within(panel).findByLabelText("Vault password for r100"), "wrong");
    await user.click(within(panel).getByRole("button", { name: "Unlock" }));
    expect(await within(panel).findByText("The vault password for r100 is wrong.")).toBeInTheDocument();
    expect(targets.vaultUnlock.unlocked).not.toHaveBeenCalled();
  });

  it("updates an incompatible engine in the panel itself and reads the list again", async () => {
    const user = userEvent.setup();
    const api = enginesApi({ status: vi.fn().mockRejectedValue(refusal("remote_engine_incompatible", undefined, "v0.51.0")) });
    const { panel, terminalSessions } = await renderRefused(refusal("remote_engine_incompatible", undefined, "v0.51.0"), runTargets("r100", api));
    expect(panel).toHaveAccessibleName("The sshc on r100 does not work with the client’s");
    expect(within(panel).getByText("v0.51.0")).toBeInTheDocument();
    expect(within(panel).getByText("v0.54.0")).toBeInTheDocument();
    const calls = terminalSessions.mock.calls.length;
    await user.click(within(panel).getByRole("button", { name: "Update r100" }));
    expect(api.control).toHaveBeenCalledWith("r100", "update");
    await waitFor(() => expect(terminalSessions.mock.calls.length).toBeGreaterThan(calls));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("names the older side and its compatibility, and says what updating the engine changes", async () => {
    vi.mocked(readRunTargetCompatibility).mockResolvedValue({ current: 5, latest: { version: "v0.54.0", compatibility: 5 } });
    const older = incompatible("v0.51.0", { thisMachine: 5, remote: 4 });
    const { panel } = await renderRefused(older, runTargets("r100", enginesApi({ status: vi.fn().mockRejectedValue(older) })));
    expect(panel).toHaveTextContent("The sshc on r100 is the older one");
    expect(panel).toHaveTextContent("Compatibility 4");
    expect(panel).toHaveTextContent("Compatibility 5");
    await waitFor(() => expect(panel).toHaveTextContent("Remote session compatibility: 4 → 5"));
    expect(panel).toHaveTextContent("r100 can be used as a remote session");
  });

  it("sends the person to this machine's update, not the engine's, when this machine is the older side", async () => {
    const user = userEvent.setup();
    const api = enginesApi();
    const { panel } = await renderRefused(incompatible("v0.60.0", { thisMachine: 5, remote: 6 }), runTargets("r100", api));
    expect(panel).toHaveAccessibleName("The client’s sshc is too old to work with r100");
    expect(panel).toHaveTextContent("Updating sshc on r100 does not help");
    expect(buttonNames(panel)).not.toContain("Update r100");
    await user.click(within(panel).getByRole("button", { name: "Check the client’s update" }));
    expect(openThisMachineUpdate).toHaveBeenCalledOnce();
    expect(api.control).not.toHaveBeenCalled();
  });

  it("switches back to this machine and opens engine information for the run target", async () => {
    const user = userEvent.setup();
    const { panel, targets } = await renderRefused(refusal("remote_engine_unreachable"));
    await user.click(within(panel).getByRole("button", { name: "Switch back to localhost" }));
    expect(targets.select).toHaveBeenCalledWith(null);
    await user.click(within(panel).getByRole("button", { name: "Engine information…" }));
    expect(targets.engineInfo.ask).toHaveBeenCalledWith("r100");
  });

  it("shows nothing for this machine's own list", async () => {
    const terminalSessions = vi.fn().mockRejectedValue(refusal("remote_engine_unreachable"));
    render(<Screen api={sessionsApi(terminalSessions)} targets={runTargets(null)} />);
    await waitFor(() => expect(terminalSessions).toHaveBeenCalled());
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
  });
});

// OpeningScreen opens a session on the run target as soon as it is drawn, as the
// sidebar does after switching to the terminal screen.
function OpeningScreen({ api, targets }: { api: TerminalSessionsApi; targets: RunTargetsState }) {
  const t = useTranslate();
  const terminalSessions = useTerminalSessions(api, t);
  const splitView = useSplitView({ sessions: terminalSessions.sessions, runTarget: targets.selected });
  const [kept] = useState<KeptTerminals>(() => new Map());
  const { open } = terminalSessions;
  useEffect(() => { void open({ kind: "ssh", alias: "db" }); }, [open]);
  const connectedEngines: ReadonlySet<string> = new Set();
  return (
    <TerminalScreen
      visible
      terminalSessions={terminalSessions}
      activeSessionId={null}
      jumpingTo={null}
      kept={kept}
      showings={0}
      overviewEntries={[]}
      onShowSession={vi.fn()}
      splitView={splitView}
      settings={nothingChosen}
      hostAppearance={new Map()}
      hostVPN={new Map()}
      hostSettingsRead
      api={api}
      runTargets={targets}
      runTargetLink={{ phase: "ready", refusal: null, connectedEngines }}
      onOpenRemotePath={vi.fn()}
      onOpenSnippet={vi.fn()}
      onOSC52Change={vi.fn(async () => undefined)}
      onOpenVault={openVault}
      onOpenThisMachineUpdate={openThisMachineUpdate}
    />
  );
}

describe("TerminalScreen before the engine in use answers", () => {
  const neverAnswers = () => sessionsApi(vi.fn(() => new Promise<never>(() => undefined)));

  it("says a run target is being connected to, not that it has no sessions, and offers the way back", async () => {
    const user = userEvent.setup();
    const targets = runTargets("r100");
    render(<Screen api={neverAnswers()} targets={targets} />);
    expect(await screen.findByRole("heading", { name: "Connecting to r100" })).toBeInTheDocument();
    expect(screen.getByText("0 s elapsed")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Switch back to localhost" }));
    expect(targets.select).toHaveBeenCalledWith(null);
  });

  it("says its engine is awaited when the SSH connection is up", async () => {
    render(<Screen api={neverAnswers()} targets={runTargets("r100")} connectedEngines={new Set(["r100"])} />);
    expect(await screen.findByRole("heading", { name: "Waiting for the sshc engine on r100" })).toBeInTheDocument();
  });

  it("says this machine's sessions are being read, with no way back to offer", async () => {
    render(<Screen api={neverAnswers()} targets={runTargets(null)} />);
    expect(await screen.findByRole("heading", { name: "Loading the client's sessions" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Switch back to localhost" })).not.toBeInTheDocument();
  });
});

describe("TerminalScreen while a session opens on a run target", () => {
  it("says the host is being reached and then why it could not be", async () => {
    let refuse: (error: unknown) => void = () => undefined;
    const api = sessionsApi(vi.fn().mockResolvedValue(emptyList));
    api.openTerminalSession = vi.fn(() => new Promise<never>((_, reject) => { refuse = reject; }));
    render(<OpeningScreen api={api} targets={runTargets("r100")} />);

    expect(await screen.findByRole("heading", { name: "Connecting to r100" })).toBeInTheDocument();
    refuse(refusal("remote_engine_unreachable"));

    const panel = await screen.findByRole("region");
    expect(panel).toHaveAccessibleName("Could not connect to r100");
    expect(screen.queryByText("Connecting to r100")).not.toBeInTheDocument();
  });
});

describe("TerminalScreen before the connections' settings are read", () => {
  const session = (id: string): TerminalSession => ({
    id, kind: "ssh", alias: id, title: id, state: "connected", workspaceId: "default", startedAt: "2026-12-22T09:00:00Z", problem: "",
  });

  it("shows the session chosen after the list was drawn", async () => {
    const api = sessionsApi(vi.fn().mockResolvedValue({ sessions: [session("pelican"), session("dunlin")], maxSessions: 50 }));
    const targets = runTargets("r100");
    const { rerender } = render(<Screen api={api} targets={targets} hostSettingsRead={false} />);
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Connecting to r100" })).not.toBeInTheDocument());

    rerender(<Screen api={api} targets={targets} hostSettingsRead={false} selectedSessionId="pelican" />);
    expect(await screen.findByRole("region", { name: "Terminal for pelican" })).toBeVisible();

    rerender(<Screen api={api} targets={targets} hostSettingsRead={false} selectedSessionId="dunlin" />);
    expect(await screen.findByRole("region", { name: "Terminal for dunlin" })).toBeVisible();
  });
});

describe("TerminalScreen がターミナルに渡す設定", () => {
  const pelican: TerminalSession = {
    id: "pelican", kind: "ssh", alias: "pelican", title: "pelican", state: "connected", workspaceId: "default", startedAt: "2026-12-22T09:00:00Z", problem: "",
  };

  async function drawnWith(settings: TerminalSettings): Promise<DrawnTerminal> {
    const api = sessionsApi(vi.fn().mockResolvedValue({ sessions: [pelican], maxSessions: 50 }));
    render(<Screen api={api} targets={runTargets(null)} selectedSessionId="pelican" settings={settings} />);
    await screen.findByRole("region", { name: "Terminal for pelican" });
    return drawnTerminals.get("pelican")!;
  }

  it("プリセットで選んだ値を渡し、選んでいないものは既定で埋める", async () => {
    const { settings, appearance } = await drawnWith({
      copyOnSelect: false, ligatures: true, fontSize: 18, conversationView: "split", scrollSensitivity: 3,
      appearance: { palette: "Dracula", font: "", background: "" },
    });

    expect(settings).toMatchObject({ copyOnSelect: false, ligatures: true, fontSize: 18, conversationView: "split" });
    expect(settings.operation.scrollSensitivity).toBe(3);
    expect(settings).toMatchObject({ rightClickPaste: true, webgl: true, statusLine: true, composerEnterSends: false });
    expect(settings.display.scrollbar).toBe(true);
    expect(appearance.palette).toBe("Dracula");
  });
});

describe("TerminalScreen が出す、名前と接続先が同じセッションの番号", () => {
  const shellAtHome = (id: string, startedAt: string): TerminalSession => ({
    id, kind: "shell", title: id, state: "connected", workspaceId: "default", startedAt, problem: "",
    presentation: { displayTitle: "bash ~", titleSource: "program", titlePinned: false, program: "bash", directory: "~" },
  });
  const listing = { sessions: [shellAtHome("first", "2027-01-02T09:00:00Z"), shellAtHome("second", "2027-01-02T09:01:00Z")], maxSessions: 50 };

  it("番号の付いたセッションを出すと、ブラウザのタブの名前にも番号が入る", async () => {
    render(<Screen api={sessionsApi(vi.fn().mockResolvedValue(listing))} targets={runTargets(null)} selectedSessionId="second" />);

    expect(await screen.findByRole("region", { name: "Terminal for second" })).toHaveTextContent("2");
    // タブの名前は描画のあとの effect が付けるので、ターミナルが出た時点では、まだ付いていないことがある。
    await waitFor(() => expect(document.title).toBe("bash ~ 2 · sshc"));
  });

  it("一覧を読み直しているあいだも、残したターミナルの番号は消えない", async () => {
    const { rerender } = render(<Screen api={sessionsApi(vi.fn().mockResolvedValue(listing))} targets={runTargets(null)} selectedSessionId="second" />);
    await screen.findByRole("region", { name: "Terminal for second" });

    const answersLater = sessionsApi(vi.fn(() => new Promise<never>(() => undefined)));
    rerender(<Screen api={answersLater} targets={runTargets(null)} selectedSessionId="second" />);

    expect(document.title).toBe("sshc");
    expect(screen.getByRole("region", { name: "Terminal for second" })).toHaveTextContent("2");
  });
});
