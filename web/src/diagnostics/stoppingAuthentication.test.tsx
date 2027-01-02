import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthenticationResponse, DiagnosticsApi, EffectiveResponse } from "../api/diagnostics";
import type { VPNOverview } from "../api/vpn";
import { ConnectionChecks } from "../connections/ConnectionChecks";
import { LanguageProvider } from "../i18n/context";
import { EngineApisProvider, useEngineApis } from "../shell/engineApis";
import { routeProgressIntervalMs } from "../vpn/vpnOverviewPolling";
import { DiagnosticsPanel } from "./DiagnosticsPanel";

const stoppedText = "認証の確認を停止しました。";
const approvalText = "スマートフォンでの承認を待っています";

const authenticated: AuthenticationResponse = { outcome: "authenticated", authenticated: true, method: "publickey", detail: "", truncated: false };

function inspectionThrough(hops: string[] = []): EffectiveResponse {
  return {
    alias: "pelican", executableDirectives: [], sources: [], complexities: [],
    route: hops.map((hop, index) => ({ order: index + 1, depth: 0, parent: "pelican", hop, hostname: hop, user: "deploy", port: "22", complex: false })),
  };
}

// heldAuthentication は、中断されるまで答えない認証の確認である。受け取った signal を控える。
function heldAuthentication() {
  const signals: AbortSignal[] = [];
  const authentication = vi.fn((_alias: string, _acknowledged: boolean, signal?: AbortSignal) =>
    new Promise<AuthenticationResponse>((_, reject) => {
      signals.push(signal!);
      signal!.addEventListener("abort", () => reject(signal!.reason as Error));
    }));
  return { authentication, signals };
}

function diagnosticsApi(overrides: Partial<DiagnosticsApi>): DiagnosticsApi {
  return {
    configCheck: vi.fn().mockResolvedValue({ root: "~/.ssh/config", files: [], diagnostics: [] }),
    effective: vi.fn().mockResolvedValue(inspectionThrough()),
    reachability: vi.fn(),
    authentication: vi.fn().mockResolvedValue(authenticated),
    ...overrides,
  };
}

// routeWaitingForApproval は、connections が経由する VPN ルート tundra が、承認を待っている一覧である。
function routeWaitingForApproval(connections: string[]): VPNOverview {
  return {
    available: true, checking: false,
    profiles: [{
      profile: { name: "tundra", backend: "openconnect" }, running: true, relaySocket: "", connections, openConnections: 1, phase: "approval",
    }],
  };
}

function Engine({ overview, children }: { overview: VPNOverview; children: React.ReactNode }) {
  const apis = useEngineApis();
  return (
    <LanguageProvider initial="ja">
      <EngineApisProvider apis={{ ...apis, vpn: { ...apis.vpn, vpnOverview: () => Promise.resolve(overview) } }}>{children}</EngineApisProvider>
    </LanguageProvider>
  );
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

// settle は、答えの届いた Promise と、ms のあいだの読み直しを進める。
async function settle(ms = 0) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

// どちらの画面も、同じ確認を始める。
const screens = [
  {
    name: "Diagnostics",
    button: "認証を確認",
    show: (api: DiagnosticsApi, alias = "pelican") => <DiagnosticsPanel api={api} host={alias} />,
  },
  {
    name: "接続先の接続確認",
    button: "保存済み設定で認証を確認",
    show: (api: DiagnosticsApi, alias = "pelican") => <ConnectionChecks api={api} alias={alias} disabled={false} resetKey={0} />,
  },
];

// スマホでは、確認のボタンが下のナビゲーションのすぐ上にあり、その下に足した文はナビゲーションに隠れる。
it("接続先の接続確認は、待っているものと停止したことを、見える所までスクロールして表示する", async () => {
  const shown: (string | null)[] = [];
  const scrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, "scrollIntoView");
  Element.prototype.scrollIntoView = function (this: Element) { shown.push(this.textContent); };
  try {
    const { authentication } = heldAuthentication();
    render(
      <Engine overview={routeWaitingForApproval(["pelican"])}>
        <ConnectionChecks api={diagnosticsApi({ authentication })} alias="pelican" disabled={false} resetKey={0} />
      </Engine>,
    );
    fireEvent.click(screen.getByRole("button", { name: "保存済み設定で認証を確認" }));
    await settle(routeProgressIntervalMs);
    fireEvent.click(screen.getByRole("button", { name: "停止" }));
    await settle();

    expect(shown).toEqual([expect.stringContaining(approvalText), stoppedText]);
  } finally {
    if (scrollIntoView === undefined) Reflect.deleteProperty(Element.prototype, "scrollIntoView");
    else Object.defineProperty(Element.prototype, "scrollIntoView", scrollIntoView);
  }
});

describe.each(screens)("$nameの認証の確認", ({ button, show }) => {
  async function start(api: DiagnosticsApi, overview = routeWaitingForApproval(["pelican"])) {
    const shown = render(<Engine overview={overview}>{show(api)}</Engine>);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: button }));
    await settle();
    return { ...shown, showAlias: (alias: string) => shown.rerender(<Engine overview={overview}>{show(api, alias)}</Engine>) };
  }

  it("停止すると、確認を中断し、失敗ではなく停止したことを表示する", async () => {
    const { authentication, signals } = heldAuthentication();
    await start(diagnosticsApi({ authentication }));

    fireEvent.click(screen.getByRole("button", { name: "停止" }));
    await settle();

    expect(signals.map((signal) => signal.aborted)).toEqual([true]);
    expect(screen.getByText(stoppedText)).toBeVisible();
    expect(screen.queryByText(/認証テストを実行できませんでした/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "停止" })).not.toBeInTheDocument();
  });

  it("停止したあとに、もう一度確認できる", async () => {
    const { authentication } = heldAuthentication();
    const api = diagnosticsApi({ authentication });
    await start(api);
    fireEvent.click(screen.getByRole("button", { name: "停止" }));
    await settle();

    authentication.mockResolvedValue(authenticated);
    fireEvent.click(screen.getByRole("button", { name: button }));
    await settle();

    expect(screen.getByText(/認証に成功しました/)).toBeVisible();
    expect(screen.queryByText(stoppedText)).not.toBeInTheDocument();
  });

  it("設定を読んでいるあいだに停止すると、認証を始めない", async () => {
    let answer: (inspection: EffectiveResponse) => void = () => undefined;
    const api = diagnosticsApi({ effective: vi.fn(() => new Promise<EffectiveResponse>((resolve) => { answer = resolve; })) });
    await start(api);

    fireEvent.click(screen.getByRole("button", { name: "停止" }));
    await settle();
    answer(inspectionThrough());
    await settle();

    expect(screen.getByText(stoppedText)).toBeVisible();
    expect(api.authentication).not.toHaveBeenCalled();
  });

  it("VPNルートの承認を待っているあいだ、どのルートの何を待っているかを表示し、結果が届いたら消す", async () => {
    let answer: (result: AuthenticationResponse) => void = () => undefined;
    await start(diagnosticsApi({ authentication: vi.fn(() => new Promise<AuthenticationResponse>((resolve) => { answer = resolve; })) }));

    await settle(routeProgressIntervalMs);
    expect(screen.getByText(approvalText)).toBeVisible();
    expect(screen.getByText("tundra")).toBeVisible();

    answer(authenticated);
    await settle();
    expect(screen.queryByText(approvalText)).not.toBeInTheDocument();
  });

  it("踏み台がVPNを経由するときも、待っているものを表示する", async () => {
    const { authentication } = heldAuthentication();
    const effective = vi.fn().mockResolvedValue(inspectionThrough(["deploy@Mirage:2222"]));
    await start(diagnosticsApi({ authentication, effective }), routeWaitingForApproval(["mirage"]));

    await settle(routeProgressIntervalMs);

    expect(screen.getByText(approvalText)).toBeVisible();
  });

  it("ほかの接続先のVPNルートが承認を待っていても、表示しない", async () => {
    const { authentication } = heldAuthentication();
    await start(diagnosticsApi({ authentication }), routeWaitingForApproval(["dunlin"]));

    await settle(routeProgressIntervalMs);

    expect(screen.queryByText(approvalText)).not.toBeInTheDocument();
  });

  it("別の接続先に替えると、前の接続先の確認を中断し、何も表示しない", async () => {
    const { authentication, signals } = heldAuthentication();
    const { showAlias } = await start(diagnosticsApi({ authentication }));

    showAlias("mirage");
    await settle();

    expect(signals.map((signal) => signal.aborted)).toEqual([true]);
    expect(screen.queryByText(stoppedText)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: button })).toBeEnabled();
  });

  it("画面を離れると、確認を中断する", async () => {
    const { authentication, signals } = heldAuthentication();
    const { unmount } = await start(diagnosticsApi({ authentication }));

    unmount();

    expect(signals.map((signal) => signal.aborted)).toEqual([true]);
  });
});
