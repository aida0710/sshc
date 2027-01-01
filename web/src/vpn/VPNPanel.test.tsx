import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeAndroidBridge } from "../android/fakeAndroidBridge";
import { ApiError } from "../api/client";
import type { VPNApi, VPNOverview, VPNProfile } from "../api/vpn";
import { showRunTargetForTests } from "../settings/settingsStore";
import { captureNavigationBlocker } from "../testing/navigationBlocker";
import { VPNPanel } from "./VPNPanel";
import { overviewRefreshIntervalMs, routeProgressIntervalMs } from "./vpnOverviewPolling";

// tundraProfile は、L2TP/IPsec のプロファイルである。接続先は持たない。
const tundraProfile: VPNProfile = {
  name: "tundra",
  backend: "l2tp_ipsec",
  dns: ["10.9.9.53"],
  l2tp: { server: "vpn.example.jp", username: "tester" },
};

function overview(overrides: Partial<VPNOverview> = {}): VPNOverview {
  return {
    available: true,
    checking: false,
    profiles: [
      {
        profile: tundraProfile,
        running: true,
        relaySocket: "/home/tester/.ssh/sshc/vpn/tundra/relay.sock",
        connections: ["lab"],
        openConnections: 0,
        tunnel: {
          backend: "l2tp_ipsec",
          interface: "ppp0",
          address: "10.20.30.40",
          since: "2026-09-23T01:02:03Z",
        },
      },
    ],
    ...overrides,
  };
}

// storedTundraSecrets は、tundra の Vault にある、取り出せるシークレットである。
const storedTundraSecrets = { l2tpPassword: "the stored password", ipsecPsk: "the stored key" };

const peerPublicKey = "bBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBA=";
const privateKey = "aAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAA=";

// startingOverview は、tundra のルートを用意している最中の一覧である。
function startingOverview(): VPNOverview {
  return overview({
    profiles: [{
      profile: tundraProfile,
      running: true,
      relaySocket: "",
      connections: [],
      openConnections: 0,
      phase: "image",
    }],
  });
}

// stoppedOverview は、tundra が止まっている一覧である。
function stoppedOverview(): VPNOverview {
  return overview({
    profiles: [{
      profile: tundraProfile,
      running: false,
      relaySocket: "",
      connections: [],
      openConnections: 0,
    }],
  });
}

// wireGuardConfig は、鍵をそのまま書いた WireGuard の設定ファイルである。
function wireGuardConfig(extra: string[] = []): string {
  return [
    "[Interface]", `PrivateKey = ${privateKey}`, "Address = 10.0.0.2/32", ...extra,
    "", "[Peer]", `PublicKey = ${peerPublicKey}`, "Endpoint = vpn.example.jp:51820", "AllowedIPs = 10.0.0.0/24", "",
  ].join("\n");
}

// pasteWireGuardConfig は、設定ファイルの欄へ貼り付ける。user.type は [ と { を特別に読むので、
// 値を直に入れる。
function pasteWireGuardConfig(form: HTMLElement, text: string) {
  fireEvent.change(within(form).getByLabelText("Configuration file"), { target: { value: text } });
}

// fillWireGuardProfile は、作成フォームへ WireGuard のプロファイルをひとつ入れる。
async function fillWireGuardProfile(user: ReturnType<typeof userEvent.setup>, form: HTMLElement) {
  await user.type(within(form).getByLabelText("Name"), "lab");
  pasteWireGuardConfig(form, wireGuardConfig());
}

// chooseRowAction は、プロファイルの行の「…」を開き、その操作を選ぶ。
async function chooseRowAction(user: ReturnType<typeof userEvent.setup>, route: HTMLElement, label: string) {
  await user.click(within(route).getByRole("button", { name: `Actions for ${route.getAttribute("aria-label") ?? ""}` }));
  await user.click(screen.getByRole("menuitem", { name: label }));
}

// rowActionItem は、プロファイルの行の「…」を開き、その操作の項目を返す。選ばずに、状態だけを見る。
async function rowActionItem(user: ReturnType<typeof userEvent.setup>, route: HTMLElement, label: string) {
  await user.click(within(route).getByRole("button", { name: `Actions for ${route.getAttribute("aria-label") ?? ""}` }));
  return screen.getByRole("menuitem", { name: label });
}

function buildApi(overrides: Partial<VPNApi> = {}): VPNApi {
  return {
    vpnOverview: vi.fn().mockResolvedValue(overview()),
    createVPNProfile: vi.fn().mockResolvedValue(overview()),
    saveVPNProfile: vi.fn().mockResolvedValue(overview()),
    removeVPNProfile: vi.fn().mockResolvedValue(overview({ profiles: [] })),
    renameVPNProfile: vi.fn().mockResolvedValue(overview()),
    vpnLogs: vi.fn().mockResolvedValue({ lines: "starting IPsec\n" }),
    startVPNRoute: vi.fn().mockResolvedValue(overview()),
    disconnectVPNRoute: vi.fn().mockResolvedValue(overview()),
    revealVPNSecrets: vi.fn().mockResolvedValue(storedTundraSecrets),
    ...overrides,
  };
}

describe("VPNPanel", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    act(() => showRunTargetForTests(null));
  });

  it("shows each profile with its type, server, state and the connections that use it", async () => {
    render(<VPNPanel api={buildApi()} />);

    const route = await screen.findByRole("article", { name: "tundra" });
    expect(within(route).getByText("L2TP/IPsec · vpn.example.jp")).toBeVisible();
    expect(within(route).getByText("route open")).toBeVisible();
    const connections = within(route).getByRole("list", { name: "Connections using this profile" });
    expect(within(connections).getByText("lab")).toBeVisible();
  });

  it("reads the VPN profiles again when asked after the first read fails", async () => {
    const vpnOverview = vi.fn()
      .mockRejectedValueOnce(new Error("vpn_failed"))
      .mockResolvedValue(overview());
    render(<VPNPanel api={buildApi({ vpnOverview })} />);

    await userEvent.click(await screen.findByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("article", { name: "tundra" })).toBeVisible();
  });

  it("only lists the connections, and says the profile is attached to a connection in Connections", async () => {
    render(<VPNPanel api={buildApi()} />);

    const route = await screen.findByRole("article", { name: "tundra" });
    expect(within(route).queryByRole("button", { name: /lab/ })).toBeNull();
    const profiles = screen.getByRole("region", { name: "VPN profiles" });
    expect(within(profiles).getByText(/change VPN on its Basic tab/)).toBeVisible();
  });

  it("says in its own words why this machine cannot open routes, and adds Docker's words as details", async () => {
    const detail = 'docker is not available: exec: "docker": executable file not found in $PATH';
    const api = buildApi({
      vpnOverview: vi.fn().mockResolvedValue(
        overview({ available: false, unavailable: "vpn_docker_missing", detail, profiles: [] }),
      ),
    });

    render(<VPNPanel api={api} />);

    expect(await screen.findByText("Docker was not found. VPN routes need Docker. Install Docker Desktop or similar.")).toBeVisible();
    expect(screen.getByText(`Details: ${detail}`)).toBeVisible();
  });

  it("only says that VPN does not run on this device in the Android app, offering nothing to install or add", async () => {
    vi.stubGlobal("sshcAndroid", fakeAndroidBridge());
    const api = buildApi({
      vpnOverview: vi.fn().mockResolvedValue(
        overview({ available: false, unavailable: "vpn_docker_missing", detail: "docker is not installed or is not on PATH", profiles: [] }),
      ),
    });
    render(<VPNPanel api={api} />);

    await waitFor(() => expect(screen.queryByText(/Loading/)).not.toBeInTheDocument());
    expect(screen.queryByText(/Docker was not found/)).not.toBeInTheDocument();
    expect(screen.queryByText(/docker is not installed/)).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "VPN profiles" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Add a VPN profile" })).not.toBeInTheDocument();
  });

  it("still lists a profile that came from another machine in the Android app", async () => {
    vi.stubGlobal("sshcAndroid", fakeAndroidBridge());
    const stopped = stoppedOverview();
    const api = buildApi({ vpnOverview: vi.fn().mockResolvedValue({ ...stopped, available: false, unavailable: "vpn_docker_missing" }) });
    render(<VPNPanel api={api} />);

    expect(await screen.findByText("tundra")).toBeVisible();
    expect(screen.queryByText(/Docker was not found/)).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Add a VPN profile" })).not.toBeInTheDocument();
  });

  it("offers to add a profile in the Android app while a remote session is chosen", async () => {
    vi.stubGlobal("sshcAndroid", fakeAndroidBridge());
    act(() => showRunTargetForTests("pelican"));
    render(<VPNPanel api={buildApi({ vpnOverview: vi.fn().mockResolvedValue(overview({ profiles: [] })) })} />);

    expect(await screen.findByRole("heading", { name: "Add a VPN profile" })).toBeVisible();
  });

  it("プロファイルが1つも無いときは、空の一覧を挟まずに追加のフォームを出す", async () => {
    render(<VPNPanel api={buildApi({ vpnOverview: vi.fn().mockResolvedValue(overview({ profiles: [] })) })} />);

    expect(await screen.findByRole("heading", { name: "Add a VPN profile" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "VPN profiles" })).toBeNull();
  });

  it("says why VPN routes are unavailable on the remote session's machine in the Android app", async () => {
    vi.stubGlobal("sshcAndroid", fakeAndroidBridge());
    act(() => showRunTargetForTests("pelican"));
    const api = buildApi({
      vpnOverview: vi.fn().mockResolvedValue(overview({ available: false, unavailable: "vpn_docker_not_running", profiles: [] })),
    });
    render(<VPNPanel api={api} />);

    expect(await screen.findByText(/Docker is not running/)).toBeVisible();
  });

  it("tells a stopped Docker apart from a missing one", async () => {
    const api = buildApi({
      vpnOverview: vi.fn().mockResolvedValue(
        overview({ available: false, unavailable: "vpn_docker_not_running", detail: "Cannot connect to the Docker daemon", profiles: [] }),
      ),
    });

    render(<VPNPanel api={api} />);

    expect(await screen.findByText(/^Docker is not running\./)).toBeVisible();
  });

  it("sends the configuration file as a secret, with its servers as the profile, and empties the form", async () => {
    const user = userEvent.setup();
    const createVPNProfile = vi.fn().mockResolvedValue(overview());
    render(<VPNPanel api={buildApi({ createVPNProfile })} />);
    const form = await screen.findByRole("region", { name: "Add a VPN profile" });

    await fillWireGuardProfile(user, form);
    await user.click(within(form).getByRole("button", { name: "Save" }));

    expect(createVPNProfile).toHaveBeenCalledWith(
      { name: "lab", backend: "wireguard", wireguard: { servers: ["vpn.example.jp"] } },
      { wireguardConfig: wireGuardConfig() },
    );
    await waitFor(() => expect(within(form).getByLabelText("Configuration file")).toHaveValue(""));
    expect(within(form).getByLabelText("Name")).toHaveValue("");
    expect(createVPNProfile.mock.calls[0]?.[0]).not.toHaveProperty("dns");
  });

  it("sends the VPN's own DNS servers, for connections whose HostName is a name", async () => {
    const user = userEvent.setup();
    const createVPNProfile = vi.fn().mockResolvedValue(overview());
    render(<VPNPanel api={buildApi({ createVPNProfile })} />);
    const form = await screen.findByRole("region", { name: "Add a VPN profile" });

    // WireGuard の DNS は、設定ファイルの DNS の行で書く。
    await user.type(within(form).getByLabelText("Name"), "lab");
    pasteWireGuardConfig(form, wireGuardConfig(["DNS = 10.0.0.53, 10.0.0.54"]));
    expect(within(form).queryByLabelText("DNS inside the VPN")).toBeNull();
    await user.click(within(form).getByRole("button", { name: "Save" }));

    expect(createVPNProfile).toHaveBeenCalledWith(
      expect.objectContaining({ dns: ["10.0.0.53", "10.0.0.54"] }),
      expect.anything(),
    );
    expect(createVPNProfile.mock.calls[0]?.[0]).not.toHaveProperty("target");
  });

  // ユーザーが知っているのは製品の名前なので、プロトコルは製品名で選べる。送るのは
  // openconnect のプロトコル名のままである。
  it("offers OpenConnect protocols by product name and sends the protocol name", async () => {
    const user = userEvent.setup();
    const createVPNProfile = vi.fn().mockResolvedValue(overview());
    render(<VPNPanel api={buildApi({ createVPNProfile })} />);
    const form = await screen.findByRole("region", { name: "Add a VPN profile" });

    await user.selectOptions(within(form).getByLabelText("Type"), "openconnect");
    const protocol = within(form).getByLabelText("Protocol the device speaks");
    expect(within(protocol).getByRole("option", { name: "Palo Alto Networks GlobalProtect (gp)" })).toBeInTheDocument();
    expect(within(protocol).getByRole("option", { name: "Fortinet FortiGate (fortinet)" })).toBeInTheDocument();
    await user.type(within(form).getByLabelText("Name"), "office");
    await user.type(within(form).getByLabelText("VPN server"), "vpn.example.jp");
    await user.type(within(form).getByLabelText("VPN username"), "tester");
    await user.type(within(form).getByLabelText("VPN password"), "a password");
    await user.selectOptions(protocol, "Palo Alto Networks GlobalProtect (gp)");
    await user.click(within(form).getByRole("button", { name: "Save" }));

    const [profile] = createVPNProfile.mock.calls[0] ?? [];
    expect(profile.openconnect).toEqual(expect.objectContaining({ protocol: "gp" }));
  });

  it("waits for approval without sending a second answer when the device asks nothing", async () => {
    const user = userEvent.setup();
    const createVPNProfile = vi.fn().mockResolvedValue(overview());
    render(<VPNPanel api={buildApi({ createVPNProfile })} />);
    const form = await screen.findByRole("region", { name: "Add a VPN profile" });

    await user.selectOptions(within(form).getByLabelText("Type"), "openconnect");
    await user.type(within(form).getByLabelText("Name"), "office");
    await user.type(within(form).getByLabelText("VPN server"), "vpn.example.jp");
    await user.type(within(form).getByLabelText("VPN username"), "tester");
    await user.type(within(form).getByLabelText("VPN password"), "a password");
    await user.selectOptions(within(form).getByLabelText("Second factor"), "approve");
    await user.click(within(form).getByRole("button", { name: "Save" }));

    const [profile] = createVPNProfile.mock.calls[0] ?? [];
    expect(profile.openconnect).toEqual(
      expect.objectContaining({ secondFactor: "approve" }),
    );
    expect(profile.openconnect).not.toHaveProperty("approvalWord");
  });

  it("sends the word the device asks for when one is given", async () => {
    const user = userEvent.setup();
    const createVPNProfile = vi.fn().mockResolvedValue(overview());
    render(<VPNPanel api={buildApi({ createVPNProfile })} />);
    const form = await screen.findByRole("region", { name: "Add a VPN profile" });

    await user.selectOptions(within(form).getByLabelText("Type"), "openconnect");
    await user.type(within(form).getByLabelText("Name"), "office");
    await user.type(within(form).getByLabelText("VPN server"), "vpn.example.jp");
    await user.type(within(form).getByLabelText("VPN username"), "tester");
    await user.type(within(form).getByLabelText("VPN password"), "a password");
    await user.selectOptions(within(form).getByLabelText("Second factor"), "approve");
    await user.type(within(form).getByLabelText("Word to send as the second answer"), "push");
    await user.click(within(form).getByRole("button", { name: "Save" }));

    expect(createVPNProfile).toHaveBeenCalledWith(
      expect.objectContaining({
        openconnect: expect.objectContaining({ secondFactor: "approve", approvalWord: "push" }),
      }),
      { openconnectPassword: "a password" },
    );
  });

  it("carries the TOTP seed only when the second factor uses one", async () => {
    const user = userEvent.setup();
    const createVPNProfile = vi.fn().mockResolvedValue(overview());
    render(<VPNPanel api={buildApi({ createVPNProfile })} />);
    const form = await screen.findByRole("region", { name: "Add a VPN profile" });

    await user.selectOptions(within(form).getByLabelText("Type"), "openconnect");
    await user.type(within(form).getByLabelText("Name"), "office");
    await user.type(within(form).getByLabelText("VPN server"), "vpn.example.jp");
    await user.type(within(form).getByLabelText("VPN username"), "tester");
    await user.type(within(form).getByLabelText("VPN password"), "a password");
    await user.selectOptions(within(form).getByLabelText("Second factor"), "totp");
    // TOTPのシークレットを入力するまでは保存できない。
    expect(within(form).getByRole("button", { name: "Save" })).toBeDisabled();
    await user.type(within(form).getByLabelText("Second factor TOTP seed"), "GEZDGNBVGY3TQOJQ");
    await user.click(within(form).getByRole("button", { name: "Save" }));

    expect(createVPNProfile).toHaveBeenCalledWith(
      expect.objectContaining({ openconnect: expect.objectContaining({ secondFactor: "totp" }) }),
      { openconnectPassword: "a password", openconnectTotpSecret: "GEZDGNBVGY3TQOJQ" },
    );
  });

  it("says what it is waiting for while a route is being opened, and stops saying it once it is up", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const starting = overview({
        profiles: [{
          profile: tundraProfile,
          running: true,
          relaySocket: "",
          connections: [],
          openConnections: 0,
          phase: "image",
        }],
      });
      const vpnOverview = vi.fn().mockResolvedValueOnce(starting).mockResolvedValue(overview());
      render(<VPNPanel api={buildApi({ vpnOverview })} />);

      expect(await screen.findByText(/preparing the image/)).toBeVisible();

      // 読み直しの間隔を越えるまで時計を進める。遅いマシンでも、読み直しが
      // 始まる前に待ちを打ち切らない。
      await act(async () => {
        await vi.advanceTimersByTimeAsync(routeProgressIntervalMs * 2);
      });

      await waitFor(() => expect(screen.getByText(/route open/)).toBeVisible(), { timeout: 5000 });
      expect(screen.queryByText(/preparing the image/)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows what the tunnel inside the container is carrying", async () => {
    render(<VPNPanel api={buildApi()} />);

    const route = await screen.findByRole("article", { name: "tundra" });
    expect(within(route).getByText("ppp0")).toBeVisible();
    expect(within(route).getByText("10.20.30.40")).toBeVisible();
  });

  it("shows the container's output without sending anyone to docker", async () => {
    const user = userEvent.setup();
    const vpnLogs = vi.fn().mockResolvedValue({ lines: "starting IPsec\n" });
    render(<VPNPanel api={buildApi({ vpnLogs })} />);
    const route = await screen.findByRole("article", { name: "tundra" });

    await chooseRowAction(user, route, "Logs");

    expect(vpnLogs).toHaveBeenCalledWith("tundra");
    expect(await screen.findByText(/starting IPsec/)).toBeVisible();
  });

  it("explains why the logs could not be read instead of showing nothing", async () => {
    const user = userEvent.setup();
    const vpnLogs = vi.fn().mockRejectedValue(new ApiError("vpn_docker_missing", 409, null));
    render(<VPNPanel api={buildApi({ vpnLogs })} />);
    const route = await screen.findByRole("article", { name: "tundra" });

    await chooseRowAction(user, route, "Logs");

    expect(await screen.findByRole("alert")).toHaveTextContent(/Docker/);
  });

  it("renames a route to the name that was typed", async () => {
    const user = userEvent.setup();
    const renameVPNProfile = vi.fn().mockResolvedValue(overview());
    render(<VPNPanel api={buildApi({ renameVPNProfile })} />);
    const route = await screen.findByRole("article", { name: "tundra" });

    await chooseRowAction(user, route, "Rename");
    const dialog = screen.getByRole("dialog");
    await user.clear(within(dialog).getByLabelText("New name"));
    await user.type(within(dialog).getByLabelText("New name"), "tains");
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));

    expect(renameVPNProfile).toHaveBeenCalledWith("tundra", "tains");
  });

  it("says what is wrong with a new name in the name field, without asking the engine", async () => {
    const user = userEvent.setup();
    const renameVPNProfile = vi.fn().mockResolvedValue(overview());
    render(<VPNPanel api={buildApi({ renameVPNProfile })} />);
    const route = await screen.findByRole("article", { name: "tundra" });

    await chooseRowAction(user, route, "Rename");
    const dialog = screen.getByRole("dialog");
    await user.clear(within(dialog).getByLabelText("New name"));
    await user.type(within(dialog).getByLabelText("New name"), "tundra/office");
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));

    expect(within(dialog).getByLabelText("New name")).toHaveAccessibleDescription(
      "This is not written in a form this field accepts.",
    );
    expect(renameVPNProfile).not.toHaveBeenCalled();
  });

  it("names the field when the engine refuses a new name", async () => {
    const user = userEvent.setup();
    const renameVPNProfile = vi.fn().mockRejectedValue(
      new ApiError("vpn_profile_invalid", 400, {
        code: "vpn_profile_invalid", message: "request rejected", field: "name", reason: "format",
      }),
    );
    render(<VPNPanel api={buildApi({ renameVPNProfile })} />);
    const route = await screen.findByRole("article", { name: "tundra" });

    await chooseRowAction(user, route, "Rename");
    const dialog = screen.getByRole("dialog");
    await user.clear(within(dialog).getByLabelText("New name"));
    await user.type(within(dialog).getByLabelText("New name"), "tains");
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Name: This is not written in a form this field accepts.");
  });

  it("keeps a newer answer when an older status reading arrives late", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let answerLateReading: (value: VPNOverview) => void = () => undefined;
      const lateReading = new Promise<VPNOverview>((resolve) => {
        answerLateReading = resolve;
      });
      const vpnOverview = vi.fn().mockResolvedValueOnce(startingOverview()).mockReturnValueOnce(lateReading);
      const disconnectVPNRoute = vi.fn().mockResolvedValue(stoppedOverview());
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      render(<VPNPanel api={buildApi({ vpnOverview, disconnectVPNRoute })} />);
      expect(await screen.findByText(/preparing the image/)).toBeVisible();

      // 読み直しが始まり、その応答が返る前に、ユーザーがルートを止める。
      await act(async () => {
        await vi.advanceTimersByTimeAsync(routeProgressIntervalMs * 2);
      });
      await waitFor(() => expect(vpnOverview).toHaveBeenCalledTimes(2), { timeout: 5000 });
      await user.click(screen.getByRole("button", { name: "Disconnect" }));
      await waitFor(() => expect(screen.getByText(/stopped/)).toBeVisible());

      await act(async () => {
        answerLateReading(startingOverview());
        await lateReading;
      });

      expect(screen.getByText(/stopped/)).toBeVisible();
      expect(screen.queryByText(/preparing the image/)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not read the status again while another operation is still running", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const vpnOverview = vi.fn().mockResolvedValue(startingOverview());
      const disconnectVPNRoute = vi.fn().mockReturnValue(new Promise<VPNOverview>(() => undefined));
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      render(<VPNPanel api={buildApi({ vpnOverview, disconnectVPNRoute })} />);
      expect(await screen.findByText(/preparing the image/)).toBeVisible();

      await user.click(screen.getByRole("button", { name: "Disconnect" }));
      const readingsBefore = vpnOverview.mock.calls.length;
      await act(async () => {
        vi.advanceTimersByTime(6000);
        await Promise.resolve();
      });

      expect(vpnOverview).toHaveBeenCalledTimes(readingsBefore);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps reading the status while a route is being opened, to show how far it got", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const vpnOverview = vi.fn().mockResolvedValueOnce(stoppedOverview()).mockResolvedValue(startingOverview());
      const startVPNRoute = vi.fn().mockReturnValue(new Promise<VPNOverview>(() => undefined));
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      render(<VPNPanel api={buildApi({ vpnOverview, startVPNRoute })} />);
      const route = await screen.findByRole("article", { name: "tundra" });

      await user.click(within(route).getByRole("button", { name: "Connect" }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(routeProgressIntervalMs * 2);
      });

      expect(await screen.findByText(/preparing the image/, undefined, { timeout: 5000 })).toBeVisible();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows a route that was started from somewhere else, and lets it be disconnected without reopening the screen", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      // 画面を開いたときは止まっていたルートを、ほかの画面の接続が起動する。
      const vpnOverview = vi.fn().mockResolvedValueOnce(stoppedOverview()).mockResolvedValue(overview());
      render(<VPNPanel api={buildApi({ vpnOverview })} />);
      const route = await screen.findByRole("article", { name: "tundra" });
      expect(within(route).getByRole("button", { name: "Disconnect" })).toBeDisabled();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(overviewRefreshIntervalMs * 2);
      });

      await waitFor(() => expect(within(route).getByText(/route open/)).toBeVisible(), { timeout: 5000 });
      expect(within(route).getByRole("button", { name: "Disconnect" })).toBeEnabled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows a route that was stopped from somewhere else as stopped without reopening the screen", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      // 誰も使わなくなったルートは、sshcエンジンが停止する。
      const vpnOverview = vi.fn().mockResolvedValueOnce(overview()).mockResolvedValue(stoppedOverview());
      render(<VPNPanel api={buildApi({ vpnOverview })} />);
      const route = await screen.findByRole("article", { name: "tundra" });
      expect(within(route).getByText(/route open/)).toBeVisible();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(overviewRefreshIntervalMs * 2);
      });

      await waitFor(() => expect(within(route).getByText(/stopped/)).toBeVisible(), { timeout: 5000 });
      expect(within(route).getByRole("button", { name: "Disconnect" })).toBeDisabled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("lists the profiles without waiting for the route states, then fills the states in", async () => {
    let answerRoutes: (value: VPNOverview) => void = () => undefined;
    const routes = new Promise<VPNOverview>((resolve) => {
      answerRoutes = resolve;
    });
    const vpnOverview = vi.fn((options?: { waitForRoutes?: boolean }) =>
      options?.waitForRoutes === false ? Promise.resolve(overview({ checking: true })) : routes);
    render(<VPNPanel api={buildApi({ vpnOverview })} />);

    // ルートの状態を確かめているあいだも、プロファイルは見えていて、状態は言わない。
    const route = await screen.findByRole("article", { name: "tundra" });
    expect(within(route).getByText(/checking/)).toBeVisible();
    expect(within(route).queryByText(/route open/)).toBeNull();
    expect(within(route).getByRole("button", { name: "Connect" })).toBeDisabled();
    expect(within(route).getByRole("button", { name: "Disconnect" })).toBeDisabled();
    expect(vpnOverview).toHaveBeenNthCalledWith(1, { waitForRoutes: false });
    await waitFor(() => expect(vpnOverview).toHaveBeenCalledTimes(2));
    expect(vpnOverview).toHaveBeenNthCalledWith(2);

    await act(async () => {
      answerRoutes(overview());
      await routes;
    });

    await waitFor(() => expect(within(route).getByText(/route open/)).toBeVisible());
    expect(within(route).getByRole("button", { name: "Disconnect" })).toBeEnabled();
  });

  it("does not say why routes cannot be opened while it is still checking", async () => {
    // 確かめる前の一覧の available は、まだ分からない。
    const vpnOverview = vi.fn((options?: { waitForRoutes?: boolean }) =>
      options?.waitForRoutes === false
        ? Promise.resolve(overview({ checking: true, available: false, unavailable: "vpn_docker_missing" }))
        : new Promise<VPNOverview>(() => undefined));
    render(<VPNPanel api={buildApi({ vpnOverview })} />);

    await screen.findByRole("article", { name: "tundra" });
    expect(screen.queryByText("The client cannot open VPN routes.")).toBeNull();
    expect(screen.queryByText(/Docker was not found/)).toBeNull();
  });

  it("asks before disconnecting a route that connections are using, and says how many are cut", async () => {
    const user = userEvent.setup();
    const disconnectVPNRoute = vi.fn().mockResolvedValue(stoppedOverview());
    const inUse = overview();
    inUse.profiles[0]!.openConnections = 2;
    render(<VPNPanel api={buildApi({ vpnOverview: vi.fn().mockResolvedValue(inUse), disconnectVPNRoute })} />);
    const route = await screen.findByRole("article", { name: "tundra" });

    await user.click(within(route).getByRole("button", { name: "Disconnect" }));

    const dialog = screen.getByRole("dialog", { name: "Disconnect tundra?" });
    expect(dialog).toHaveTextContent(
      "The connections using this VPN route (2) are disconnected too, and do not reconnect automatically.",
    );
    expect(disconnectVPNRoute).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Disconnect" }));
    expect(disconnectVPNRoute).toHaveBeenCalledWith("tundra");
    await waitFor(() => expect(within(route).getByText(/stopped/)).toBeVisible());
  });

  it("keeps the route when disconnecting is cancelled", async () => {
    const user = userEvent.setup();
    const disconnectVPNRoute = vi.fn().mockResolvedValue(stoppedOverview());
    const inUse = overview();
    inUse.profiles[0]!.openConnections = 1;
    render(<VPNPanel api={buildApi({ vpnOverview: vi.fn().mockResolvedValue(inUse), disconnectVPNRoute })} />);
    const route = await screen.findByRole("article", { name: "tundra" });

    await user.click(within(route).getByRole("button", { name: "Disconnect" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(disconnectVPNRoute).not.toHaveBeenCalled();
    expect(within(route).getByText(/route open/)).toBeVisible();
  });

  it("disconnects a route that no connection is using without asking", async () => {
    const user = userEvent.setup();
    const disconnectVPNRoute = vi.fn().mockResolvedValue(stoppedOverview());
    render(<VPNPanel api={buildApi({ disconnectVPNRoute })} />);
    const route = await screen.findByRole("article", { name: "tundra" });

    await user.click(within(route).getByRole("button", { name: "Disconnect" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(disconnectVPNRoute).toHaveBeenCalledWith("tundra");
  });

  it("keeps the other profiles usable while one route is being opened", async () => {
    const user = userEvent.setup();
    const officeProfile: VPNProfile = { ...tundraProfile, name: "office" };
    const both = overview({
      profiles: [
        { profile: tundraProfile, running: false, relaySocket: "", connections: [], openConnections: 0 },
        { profile: officeProfile, running: true, relaySocket: "/run/office.sock", connections: [], openConnections: 0 },
      ],
    });
    const startVPNRoute = vi.fn().mockReturnValue(new Promise<VPNOverview>(() => undefined));
    const disconnectVPNRoute = vi.fn().mockResolvedValue(both);
    render(<VPNPanel api={buildApi({ vpnOverview: vi.fn().mockResolvedValue(both), startVPNRoute, disconnectVPNRoute })} />);
    const tundra = await screen.findByRole("article", { name: "tundra" });
    const office = screen.getByRole("article", { name: "office" });

    await user.click(within(tundra).getByRole("button", { name: "Connect" }));

    expect(await rowActionItem(user, tundra, "Edit")).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(await rowActionItem(user, office, "Edit")).toBeEnabled();
    await user.keyboard("{Escape}");
    await user.click(within(office).getByRole("button", { name: "Disconnect" }));
    expect(disconnectVPNRoute).toHaveBeenCalledWith("office");
  });

  it("lets a route being opened be disconnected, and does not report the start it cut short", async () => {
    const user = userEvent.setup();
    let failStart: (error: unknown) => void = () => undefined;
    const startVPNRoute = vi.fn().mockReturnValue(new Promise<VPNOverview>((_, reject) => { failStart = reject; }));
    const disconnectVPNRoute = vi.fn().mockResolvedValue(stoppedOverview());
    render(<VPNPanel api={buildApi({ vpnOverview: vi.fn().mockResolvedValue(stoppedOverview()), startVPNRoute, disconnectVPNRoute })} />);
    const route = await screen.findByRole("article", { name: "tundra" });

    await user.click(within(route).getByRole("button", { name: "Connect" }));
    await user.click(within(route).getByRole("button", { name: "Disconnect" }));
    await act(async () => {
      failStart(new ApiError("vpn_route_disconnected", 409, { code: "vpn_route_disconnected", message: "request rejected" }));
    });

    expect(disconnectVPNRoute).toHaveBeenCalledWith("tundra");
    expect(screen.queryByText("The VPN route was disconnected, so starting it was cancelled.")).toBeNull();
    await waitFor(() => expect(within(route).getByRole("button", { name: "Connect" })).toBeEnabled());
  });

  it("asks before removing a profile, and removes it once confirmed", async () => {
    const user = userEvent.setup();
    const removeVPNProfile = vi.fn().mockResolvedValue(overview({ profiles: [] }));
    render(<VPNPanel api={buildApi({ removeVPNProfile })} />);
    const route = await screen.findByRole("article", { name: "tundra" });

    await chooseRowAction(user, route, "Remove");

    const dialog = screen.getByRole("dialog", { name: "Remove tundra?" });
    expect(removeVPNProfile).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Remove" }));
    expect(removeVPNProfile).toHaveBeenCalledWith("tundra");
    await waitFor(() => expect(screen.queryByRole("article", { name: "tundra" })).toBeNull());
  });

  it("shows the row as working after the removal is confirmed, and says why the rest wait", async () => {
    const user = userEvent.setup();
    let answer: () => void = () => undefined;
    const removeVPNProfile = vi.fn(() => new Promise<VPNOverview>((resolve) => {
      answer = () => resolve(overview({ profiles: [] }));
    }));
    render(<VPNPanel api={buildApi({ removeVPNProfile })} />);
    const route = await screen.findByRole("article", { name: "tundra" });

    await chooseRowAction(user, route, "Remove");
    await user.click(within(screen.getByRole("dialog", { name: "Remove tundra?" })).getByRole("button", { name: "Remove" }));

    // 待つ間は、行が待っていると名乗り、「…」の代わりに回転の印を出す。
    expect(route).toHaveAttribute("aria-busy", "true");
    expect(within(route).queryByRole("button", { name: "Actions for tundra" })).toBeNull();
    const disconnect = within(route).getByRole("button", { name: "Disconnect" });
    expect(disconnect).toBeDisabled();
    expect(disconnect).toHaveAttribute("title", "Available once the current operation finishes.");
    const save = within(screen.getByRole("region", { name: "Add a VPN profile" })).getByRole("button", { name: "Save" });
    expect(save).toHaveAttribute("title", "Available once the current operation finishes.");
    await act(async () => answer());
    expect(screen.queryByRole("article", { name: "tundra" })).toBeNull();
  });

  it("shows the route as connecting while it is being opened, holds Connect, and says why the profile cannot be changed meanwhile", async () => {
    const user = userEvent.setup();
    const startVPNRoute = vi.fn().mockReturnValue(new Promise<VPNOverview>(() => undefined));
    render(<VPNPanel api={buildApi({ vpnOverview: vi.fn().mockResolvedValue(stoppedOverview()), startVPNRoute })} />);
    const route = await screen.findByRole("article", { name: "tundra" });

    await user.click(within(route).getByRole("button", { name: "Connect" }));

    // 用意している間はバッジが「connecting」と言うので、［Connect］は押せなくなるだけで、同じことを言わない。
    expect(within(route).getByText("connecting")).toBeVisible();
    expect(within(route).getByRole("button", { name: "Connect" })).toBeDisabled();
    expect(within(route).getByRole("button", { name: "Connect" })).not.toHaveAttribute("aria-busy");
    const edit = await rowActionItem(user, route, "Edit");
    expect(edit).toBeDisabled();
    expect(edit).toHaveAttribute(
      "title",
      "Cannot be changed while the route is being prepared. Disconnect to stop preparing it.",
    );
  });

  it("shows the new profile's Save as working until the engine answers", async () => {
    const user = userEvent.setup();
    let answer: () => void = () => undefined;
    const createVPNProfile = vi.fn(() => new Promise<VPNOverview>((resolve) => {
      answer = () => resolve(overview());
    }));
    render(<VPNPanel api={buildApi({ createVPNProfile })} />);
    const form = await screen.findByRole("region", { name: "Add a VPN profile" });

    await fillWireGuardProfile(user, form);
    const save = within(form).getByRole("button", { name: "Save" });
    await user.click(save);

    expect(save).toHaveAttribute("aria-busy", "true");
    expect(save).not.toHaveAttribute("title");
    await act(async () => answer());
    await waitFor(() => expect(save).not.toHaveAttribute("aria-busy"));
    expect(within(form).getByLabelText("Name")).toHaveValue("");
  });

  it("keeps the profile when removing is cancelled", async () => {
    const user = userEvent.setup();
    const removeVPNProfile = vi.fn().mockResolvedValue(overview({ profiles: [] }));
    render(<VPNPanel api={buildApi({ removeVPNProfile })} />);
    const route = await screen.findByRole("article", { name: "tundra" });

    await chooseRowAction(user, route, "Remove");
    await user.click(within(screen.getByRole("dialog", { name: "Remove tundra?" })).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(removeVPNProfile).not.toHaveBeenCalled();
    expect(screen.getByRole("article", { name: "tundra" })).toBeVisible();
  });

  it("keeps what was typed, secrets included, when the engine refuses to save", async () => {
    const user = userEvent.setup();
    const createVPNProfile = vi.fn().mockRejectedValue(
      new ApiError("vpn_profile_exists", 409, { code: "vpn_profile_exists", message: "request rejected" }),
    );
    render(<VPNPanel api={buildApi({ createVPNProfile })} />);
    const form = await screen.findByRole("region", { name: "Add a VPN profile" });

    await fillWireGuardProfile(user, form);
    await user.click(within(form).getByRole("button", { name: "Save" }));

    const reason = await within(form).findByRole("alert");
    expect(reason).toHaveTextContent(/already exists/);
    // 理由は［保存］のそばにだけ出す。
    expect(screen.getAllByText(/already exists/)).toHaveLength(1);
    expect(within(form).getByLabelText("Name")).toHaveValue("lab");
    expect(within(form).getByLabelText("Configuration file")).toHaveValue(wireGuardConfig());
    expect(within(form).getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("forgets the secrets of the previous type when the type is switched", async () => {
    const user = userEvent.setup();
    render(<VPNPanel api={buildApi()} />);
    const form = await screen.findByRole("region", { name: "Add a VPN profile" });

    pasteWireGuardConfig(form, wireGuardConfig());
    await user.selectOptions(within(form).getByLabelText("Type"), "l2tp_ipsec");
    await user.selectOptions(within(form).getByLabelText("Type"), "wireguard");

    expect(within(form).getByLabelText("Configuration file")).toHaveValue("");
  });

  it("says which field is wrong before sending, next to that field", async () => {
    const user = userEvent.setup();
    const createVPNProfile = vi.fn().mockResolvedValue(overview());
    render(<VPNPanel api={buildApi({ createVPNProfile })} />);
    const form = await screen.findByRole("region", { name: "Add a VPN profile" });

    await user.selectOptions(within(form).getByLabelText("Type"), "l2tp_ipsec");
    await user.type(within(form).getByLabelText("Name"), "office");
    await user.type(within(form).getByLabelText("VPN server"), "vpn.example.jp");
    await user.type(within(form).getByLabelText("VPN username"), "tester");
    await user.type(within(form).getByLabelText("VPN password"), "a password");
    await user.type(within(form).getByLabelText("IPsec pre-shared key"), "a key");
    await user.type(within(form).getByLabelText("DNS inside the VPN"), "dns.example.jp");
    await user.click(within(form).getByRole("button", { name: "Save" }));

    const resolvers = within(form).getByLabelText("DNS inside the VPN");
    expect(resolvers).toHaveAttribute("aria-invalid", "true");
    expect(resolvers).toHaveAccessibleDescription(expect.stringContaining("Not an IPv4 address."));
    expect(createVPNProfile).not.toHaveBeenCalled();
    // 断られた項目が画面の外にあっても分かるよう、［保存］のそばでも伝える。項目を変えると消える。
    expect(within(form).getByRole("alert")).toHaveTextContent("Some values were not accepted. See the reason next to each field.");
    await user.clear(resolvers);
    expect(within(form).queryByRole("alert")).toBeNull();
  });

  // 送る前の検査（validateAPIRequest）は、長さや形の違反を項目の名前なしで断る。その前に
  // フォームが項目ごとに理由を出す。
  it("names the line of the private key when it is not a WireGuard key, instead of failing without a field", async () => {
    const user = userEvent.setup();
    const createVPNProfile = vi.fn().mockResolvedValue(overview());
    render(<VPNPanel api={buildApi({ createVPNProfile })} />);
    const form = await screen.findByRole("region", { name: "Add a VPN profile" });

    await user.type(within(form).getByLabelText("Name"), "lab");
    pasteWireGuardConfig(form, wireGuardConfig().replace(privateKey, privateKey.slice(1)));
    await user.click(within(form).getByRole("button", { name: "Save" }));

    expect(within(form).getByLabelText("Configuration file")).toHaveAccessibleDescription(
      expect.stringContaining('Line 2: "PrivateKey" is not written in a form it accepts.'),
    );
    expect(createVPNProfile).not.toHaveBeenCalled();
  });

  it("names the word sent for approval when it is longer than the engine keeps", async () => {
    const user = userEvent.setup();
    const createVPNProfile = vi.fn().mockResolvedValue(overview());
    render(<VPNPanel api={buildApi({ createVPNProfile })} />);
    const form = await screen.findByRole("region", { name: "Add a VPN profile" });

    await user.selectOptions(within(form).getByLabelText("Type"), "openconnect");
    await user.type(within(form).getByLabelText("Name"), "office");
    await user.type(within(form).getByLabelText("VPN server"), "vpn.example.jp");
    await user.type(within(form).getByLabelText("VPN username"), "tester");
    await user.type(within(form).getByLabelText("VPN password"), "a password");
    await user.selectOptions(within(form).getByLabelText("Second factor"), "approve");
    await user.type(within(form).getByLabelText("Word to send as the second answer"), "p".repeat(33));
    await user.click(within(form).getByRole("button", { name: "Save" }));

    expect(within(form).getByLabelText("Word to send as the second answer")).toHaveAccessibleDescription(
      expect.stringContaining("Too long: up to 32 characters."),
    );
    expect(createVPNProfile).not.toHaveBeenCalled();
  });

  it("names a password longer than the API accepts", async () => {
    const user = userEvent.setup();
    const createVPNProfile = vi.fn().mockResolvedValue(overview());
    render(<VPNPanel api={buildApi({ createVPNProfile })} />);
    const form = await screen.findByRole("region", { name: "Add a VPN profile" });

    await user.selectOptions(within(form).getByLabelText("Type"), "l2tp_ipsec");
    await user.type(within(form).getByLabelText("Name"), "office");
    await user.type(within(form).getByLabelText("VPN server"), "vpn.example.jp");
    await user.type(within(form).getByLabelText("VPN username"), "tester");
    await user.click(within(form).getByLabelText("VPN password"));
    await user.paste("x".repeat(257));
    await user.type(within(form).getByLabelText("IPsec pre-shared key"), "a key");
    await user.click(within(form).getByRole("button", { name: "Save" }));

    expect(within(form).getByLabelText("VPN password")).toHaveAccessibleDescription(
      expect.stringContaining("Too long: up to 256 characters."),
    );
    expect(createVPNProfile).not.toHaveBeenCalled();
  });

  it("puts the limit into the reason when a value is too long", async () => {
    const user = userEvent.setup();
    render(<VPNPanel api={buildApi()} />);
    const form = await screen.findByRole("region", { name: "Add a VPN profile" });

    await fillWireGuardProfile(user, form);
    await user.type(within(form).getByLabelText("Name"), "x".repeat(48));
    await user.click(within(form).getByRole("button", { name: "Save" }));

    expect(within(form).getByLabelText("Name")).toHaveAccessibleDescription("Too long: up to 48 characters.");
  });

  it("shows the field the engine refused next to that field", async () => {
    const user = userEvent.setup();
    const createVPNProfile = vi.fn().mockRejectedValue(
      new ApiError("vpn_secrets_missing", 400, {
        code: "vpn_secrets_missing",
        message: "request rejected",
        field: "secrets.wireguardConfig",
        reason: "format",
      }),
    );
    render(<VPNPanel api={buildApi({ createVPNProfile })} />);
    const form = await screen.findByRole("region", { name: "Add a VPN profile" });

    await fillWireGuardProfile(user, form);
    await user.click(within(form).getByRole("button", { name: "Save" }));

    expect(await within(form).findByText("This is not written in a form this field accepts.")).toBeVisible();
    expect(within(form).getByRole("alert")).toHaveTextContent("Some values were not accepted. See the reason next to each field.");
    expect(within(form).getByLabelText("Configuration file")).toHaveValue(wireGuardConfig());
  });

  it("編集の保存を断られると、理由を下の帯に出し、変更を破棄すると消す", async () => {
    const user = userEvent.setup();
    const saveVPNProfile = vi.fn().mockRejectedValue(
      new ApiError("vpn_changed_concurrently", 409, { code: "vpn_changed_concurrently", message: "request rejected" }),
    );
    render(<VPNPanel api={buildApi({ saveVPNProfile })} />);
    await chooseRowAction(user, await screen.findByRole("article", { name: "tundra" }), "Edit");
    const form = screen.getByRole("region", { name: "Edit tundra" });
    await user.type(within(form).getByLabelText("VPN username"), "2");
    await user.click(within(form).getByRole("button", { name: "Save" }));

    const reason = await screen.findByText(/^Another operation changed the same settings/);
    expect(reason.closest("[data-save-bar]")).not.toBeNull();
    await user.click(within(form).getByRole("button", { name: "Discard changes" }));
    expect(screen.queryByText(/^Another operation changed the same settings/)).toBeNull();
  });

  it("says why the route did not come up and offers its logs", async () => {
    const user = userEvent.setup();
    const startVPNRoute = vi.fn().mockRejectedValue(
      new ApiError("vpn_route_failed", 409, {
        code: "vpn_route_failed",
        message: "request rejected",
        reason: "handshake_timeout",
      }),
    );
    const vpnLogs = vi.fn().mockResolvedValue({ lines: "no handshake" });
    render(<VPNPanel api={buildApi({ startVPNRoute, vpnLogs })} />);
    const route = await screen.findByRole("article", { name: "tundra" });

    await user.click(within(route).getByRole("button", { name: "Connect" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Connecting to the VPN failed. The handshake failed. Check the keys and the server.",
    );
    await user.click(screen.getByRole("button", { name: "Show the logs" }));
    expect(vpnLogs).toHaveBeenCalledWith("tundra");
  });

  it("points to the logs when the engine did not say why the route failed", async () => {
    const user = userEvent.setup();
    const startVPNRoute = vi.fn().mockRejectedValue(
      new ApiError("vpn_route_failed", 409, { code: "vpn_route_failed", message: "request rejected" }),
    );
    render(<VPNPanel api={buildApi({ startVPNRoute })} />);
    const route = await screen.findByRole("article", { name: "tundra" });

    await user.click(within(route).getByRole("button", { name: "Connect" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("The reason could not be read. Check the logs.");
  });
  it("opens the saved values for editing, with the stored secrets taken out of the vault", async () => {
    const user = userEvent.setup();
    const saveVPNProfile = vi.fn().mockResolvedValue(overview());
    const revealVPNSecrets = vi.fn().mockResolvedValue(storedTundraSecrets);
    render(<VPNPanel api={buildApi({ saveVPNProfile, revealVPNSecrets })} />);
    const route = await screen.findByRole("article", { name: "tundra" });

    await chooseRowAction(user, route, "Edit");
    const form = screen.getByRole("region", { name: "Edit tundra" });
    expect(within(form).getByLabelText("Name")).toHaveValue("tundra");
    expect(within(form).getByLabelText("Name")).toBeDisabled();
    expect(within(form).getByLabelText("VPN server")).toHaveValue("vpn.example.jp");
    expect(within(form).getByLabelText("DNS inside the VPN")).toHaveValue("10.9.9.53");
    await waitFor(() => expect(within(form).getByLabelText("VPN password")).toHaveValue("the stored password"));
    expect(within(form).getByLabelText("IPsec pre-shared key")).toHaveValue("the stored key");
    expect(revealVPNSecrets).toHaveBeenCalledWith("tundra");
    expect(within(form).queryByText("Leave blank to keep the stored value.")).toBeNull();

    await user.clear(within(form).getByLabelText("VPN server"));
    await user.type(within(form).getByLabelText("VPN server"), "vpn2.example.jp");
    await user.click(within(form).getByRole("button", { name: "Save" }));

    expect(saveVPNProfile).toHaveBeenCalledWith(
      { name: "tundra", backend: "l2tp_ipsec", dns: ["10.9.9.53"], l2tp: { server: "vpn2.example.jp", username: "tester" } },
      storedTundraSecrets,
    );
    await waitFor(() => expect(screen.queryByRole("region", { name: "Edit tundra" })).toBeNull());
    expect(screen.getByRole("article", { name: "tundra" })).toBeVisible();
  });

  it("keeps the row being edited from being edited again, renamed or removed until the edit is closed", async () => {
    const user = userEvent.setup();
    render(<VPNPanel api={buildApi()} />);
    const route = await screen.findByRole("article", { name: "tundra" });

    await chooseRowAction(user, route, "Edit");
    for (const label of ["Edit", "Rename", "Remove"]) {
      const item = await rowActionItem(user, route, label);
      expect(item).toBeDisabled();
      expect(item).toHaveAttribute("title", "Close the edit below first.");
      await user.keyboard("{Escape}");
    }

    await user.click(within(screen.getByRole("region", { name: "Edit tundra" })).getByRole("button", { name: "Close" }));
    expect(await rowActionItem(user, route, "Remove")).toBeEnabled();
  });

  it("closes the edit of a profile that leaves the list, so one made again under its name does not open it", async () => {
    const user = userEvent.setup();
    const officeProfile: VPNProfile = { ...tundraProfile, name: "office" };
    const both = overview({
      profiles: [
        { profile: tundraProfile, running: false, relaySocket: "", connections: [], openConnections: 0 },
        { profile: officeProfile, running: false, relaySocket: "", connections: [], openConnections: 0 },
      ],
    });
    const revealVPNSecrets = vi.fn().mockResolvedValue(storedTundraSecrets);
    // tundra is removed on another machine while office is being removed here, and made again there after.
    const removeVPNProfile = vi.fn().mockResolvedValue(overview({ profiles: [], checking: true }));
    render(<VPNPanel api={buildApi({ vpnOverview: vi.fn().mockResolvedValue(both), removeVPNProfile, revealVPNSecrets })} />);
    const tundra = await screen.findByRole("article", { name: "tundra" });
    await chooseRowAction(user, tundra, "Edit");
    await waitFor(() => expect(revealVPNSecrets).toHaveBeenCalledTimes(1));

    await chooseRowAction(user, screen.getByRole("article", { name: "office" }), "Remove");
    await user.click(within(screen.getByRole("dialog", { name: "Remove office?" })).getByRole("button", { name: "Remove" }));
    expect(removeVPNProfile).toHaveBeenCalledWith("office");

    await screen.findByRole("article", { name: "office" });
    expect(screen.getByRole("article", { name: "tundra" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Edit tundra" })).toBeNull();
    expect(revealVPNSecrets).toHaveBeenCalledTimes(1);
  });

  it("hides a stored password until Show is pressed", async () => {
    const user = userEvent.setup();
    render(<VPNPanel api={buildApi()} />);
    const route = await screen.findByRole("article", { name: "tundra" });

    await chooseRowAction(user, route, "Edit");
    const form = screen.getByRole("region", { name: "Edit tundra" });
    const password = within(form).getByLabelText("VPN password");
    await waitFor(() => expect(password).toHaveValue("the stored password"));
    expect(password).toHaveAttribute("type", "password");
    await user.click(within(form).getByRole("button", { name: "Show VPN password" }));

    expect(password).toHaveAttribute("type", "text");
  });

  it("sends the secrets as they are in the fields after editing", async () => {
    const user = userEvent.setup();
    const saveVPNProfile = vi.fn().mockResolvedValue(overview());
    render(<VPNPanel api={buildApi({ saveVPNProfile })} />);
    const route = await screen.findByRole("article", { name: "tundra" });

    await chooseRowAction(user, route, "Edit");
    const form = screen.getByRole("region", { name: "Edit tundra" });
    const password = within(form).getByLabelText("VPN password");
    await waitFor(() => expect(password).toHaveValue("the stored password"));
    await user.clear(password);
    await user.type(password, "a new password");
    await user.click(within(form).getByRole("button", { name: "Save" }));

    expect(saveVPNProfile).toHaveBeenCalledWith(expect.objectContaining({ name: "tundra" }), {
      l2tpPassword: "a new password", ipsecPsk: "the stored key",
    });
  });

  it("says why the stored secrets could not be taken out, and keeps them when the fields are left blank", async () => {
    const user = userEvent.setup();
    const saveVPNProfile = vi.fn().mockResolvedValue(overview());
    const revealVPNSecrets = vi.fn().mockRejectedValue(
      new ApiError("vault_locked", 409, { code: "vault_locked", message: "request rejected" }),
    );
    render(<VPNPanel api={buildApi({ saveVPNProfile, revealVPNSecrets })} />);
    const route = await screen.findByRole("article", { name: "tundra" });

    await chooseRowAction(user, route, "Edit");
    const form = screen.getByRole("region", { name: "Edit tundra" });

    expect(await within(form).findByText(/^The stored secrets could not be taken out of the vault\. The vault is locked/))
      .toBeVisible();
    expect(within(form).getByLabelText("VPN password")).toHaveValue("");
    expect(within(form).getAllByText("Leave blank to keep the stored value.")).toHaveLength(2);
    await user.type(within(form).getByLabelText("VPN username"), "2");
    await user.click(within(form).getByRole("button", { name: "Save" }));

    expect(saveVPNProfile).toHaveBeenCalledWith(expect.objectContaining({ name: "tundra" }), {});
  });

  it("asks for the new type's secrets when the type is changed while editing", async () => {
    const user = userEvent.setup();
    const saveVPNProfile = vi.fn().mockResolvedValue(overview());
    render(<VPNPanel api={buildApi({ saveVPNProfile })} />);
    const route = await screen.findByRole("article", { name: "tundra" });

    await chooseRowAction(user, route, "Edit");
    const form = screen.getByRole("region", { name: "Edit tundra" });
    await user.selectOptions(within(form).getByLabelText("Type"), "openconnect");

    expect(within(form).queryByText("Leave blank to keep the stored value.")).toBeNull();
    expect(within(form).getByRole("button", { name: "Save" })).toBeDisabled();
    await user.type(within(form).getByLabelText("VPN password"), "a password");
    await user.click(within(form).getByRole("button", { name: "Save" }));

    expect(saveVPNProfile).toHaveBeenCalledWith(
      expect.objectContaining({ backend: "openconnect", openconnect: expect.objectContaining({ server: "vpn.example.jp" }) }),
      { openconnectPassword: "a password" },
    );
  });

  it("asks before closing an edit with changes, puts the profile back as it was, and forgets the secrets it took out", async () => {
    const user = userEvent.setup();
    const saveVPNProfile = vi.fn().mockResolvedValue(overview());
    // 2回目に開いたときは取り出せない。1回目に取り出した値が残っていれば、欄に現れる。
    const revealVPNSecrets = vi.fn()
      .mockResolvedValueOnce(storedTundraSecrets)
      .mockRejectedValueOnce(new ApiError("vault_locked", 409, { code: "vault_locked", message: "request rejected" }));
    render(<VPNPanel api={buildApi({ saveVPNProfile, revealVPNSecrets })} />);
    const route = await screen.findByRole("article", { name: "tundra" });

    await chooseRowAction(user, route, "Edit");
    const form = screen.getByRole("region", { name: "Edit tundra" });
    const password = within(form).getByLabelText("VPN password");
    await waitFor(() => expect(password).toHaveValue("the stored password"));
    await user.type(password, "x");
    await user.click(within(form).getByRole("button", { name: "Close" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Keep editing" }));
    expect(password).toHaveValue("the stored passwordx");
    await user.click(within(form).getByRole("button", { name: "Discard changes" }));
    expect(password).toHaveValue("the stored password");
    await user.click(within(form).getByRole("button", { name: "Close" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("article", { name: "tundra" })).toBeVisible();
    expect(saveVPNProfile).not.toHaveBeenCalled();
    await chooseRowAction(user, screen.getByRole("article", { name: "tundra" }), "Edit");
    const reopened = screen.getByRole("region", { name: "Edit tundra" });
    expect(await within(reopened).findByText(/^The stored secrets could not be taken out/)).toBeVisible();
    expect(within(reopened).getByLabelText("VPN password")).toHaveValue("");
    expect(within(reopened).getByLabelText("IPsec pre-shared key")).toHaveValue("");
  });

  it("keeps the edit form open and shows the refused field when the engine refuses the change", async () => {
    const user = userEvent.setup();
    const saveVPNProfile = vi.fn().mockRejectedValue(
      new ApiError("vpn_secrets_missing", 409, {
        code: "vpn_secrets_missing",
        message: "request rejected",
        field: "secrets.ipsecPsk",
        reason: "required",
      }),
    );
    render(<VPNPanel api={buildApi({ saveVPNProfile })} />);
    const route = await screen.findByRole("article", { name: "tundra" });

    await chooseRowAction(user, route, "Edit");
    const form = screen.getByRole("region", { name: "Edit tundra" });
    await user.type(within(form).getByLabelText("VPN username"), "2");
    await user.click(within(form).getByRole("button", { name: "Save" }));

    expect(await within(form).findByText("Enter a value.")).toBeVisible();
    expect(screen.getByRole("region", { name: "Edit tundra" })).toBeVisible();
  });

  it("asks before opening another profile's editor over changed values, and switches without asking when nothing changed", async () => {
    const user = userEvent.setup();
    const orchidProfile: VPNProfile = { name: "orchid", backend: "l2tp_ipsec", l2tp: { server: "vpn.orchid.example.jp", username: "tester" } };
    const twoProfiles = overview();
    twoProfiles.profiles.push({ profile: orchidProfile, running: false, relaySocket: "", connections: [], openConnections: 0 });
    render(<VPNPanel api={buildApi({ vpnOverview: vi.fn().mockResolvedValue(twoProfiles) })} />);

    await chooseRowAction(user, await screen.findByRole("article", { name: "tundra" }), "Edit");
    const tundra = screen.getByRole("region", { name: "Edit tundra" });
    // 取り出したシークレットが欄に入っただけでは、変えたことにならない。
    await waitFor(() => expect(within(tundra).getByLabelText("VPN password")).toHaveValue("the stored password"));
    await chooseRowAction(user, screen.getByRole("article", { name: "orchid" }), "Edit");
    expect(screen.queryByRole("dialog")).toBeNull();
    const orchid = screen.getByRole("region", { name: "Edit orchid" });

    await user.type(within(orchid).getByLabelText("VPN server"), "x");
    await chooseRowAction(user, screen.getByRole("article", { name: "tundra" }), "Edit");
    expect(screen.getByRole("dialog", { name: "Discard unsaved changes?" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(within(screen.getByRole("region", { name: "Edit orchid" })).getByLabelText("VPN server")).toHaveValue("vpn.orchid.example.jpx");

    await chooseRowAction(user, screen.getByRole("article", { name: "tundra" }), "Edit");
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(screen.getByRole("region", { name: "Edit tundra" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Edit orchid" })).toBeNull();
  });

  it("stops leaving the screen while a new profile is being typed", async () => {
    const user = userEvent.setup();
    const navigation = captureNavigationBlocker();
    const onNavigateLocation = vi.fn();
    render(<VPNPanel api={buildApi()} onNavigationBlockerChange={navigation.onNavigationBlockerChange} onNavigateLocation={onNavigateLocation} />);
    const form = await screen.findByRole("region", { name: "Add a VPN profile" });
    expect(navigation.registered()).toBe(false);

    await user.type(within(form).getByLabelText("Name"), "lab");
    expect(navigation.tryNavigate("/keys")).toBe(false);
    await user.click(screen.getByRole("button", { name: "Discard" }));

    expect(onNavigateLocation).toHaveBeenCalledWith("/keys");
  });

  it("追加のフォームに入力があれば、ほかのプロファイルの編集を破棄したあとも、画面を離れる前に確かめる", async () => {
    const user = userEvent.setup();
    const navigation = captureNavigationBlocker();
    render(<VPNPanel api={buildApi()} onNavigationBlockerChange={navigation.onNavigationBlockerChange} onNavigateLocation={vi.fn()} />);
    const addForm = await screen.findByRole("region", { name: "Add a VPN profile" });
    await user.type(within(addForm).getByLabelText("Name"), "lab");

    await chooseRowAction(user, screen.getByRole("article", { name: "tundra" }), "Edit");
    const editForm = screen.getByRole("region", { name: "Edit tundra" });
    await user.type(within(editForm).getByLabelText("VPN username"), "2");
    await user.click(within(editForm).getByRole("button", { name: "Close" }));
    await user.click(screen.getByRole("button", { name: "Discard" }));

    expect(screen.queryByRole("region", { name: "Edit tundra" })).toBeNull();
    expect(within(addForm).getByLabelText("Name")).toHaveValue("lab");
    expect(navigation.tryNavigate("/keys")).toBe(false);
  });
});
