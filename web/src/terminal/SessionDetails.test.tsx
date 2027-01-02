import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../i18n/context";
import { SessionDetails, type SessionDetailsContent } from "./SessionDetails";

const shown: SessionDetailsContent = {
  changedFiles: [{ path: "/work/pelican/order.go", lines: { added: 3, removed: 1 } }],
  earlierUnread: false,
  onPreviewFile: vi.fn(),
  forwards: [{ id: "pf-1", kind: "local", listen: "127.0.0.1:5173", to: "localhost:5173", problem: "", temporary: true }],
  onManageForwards: vi.fn(),
  directory: "~/projects/pelican",
  onBrowseDirectory: vi.fn(),
  destination: { text: "mirage", font: "font-name" },
  vpnProfile: "",
};

function renderDetails(more: Partial<SessionDetailsContent> = {}) {
  render(<LanguageProvider><SessionDetails content={{ ...shown, ...more }} /></LanguageProvider>);
}
const part = (name: RegExp) => screen.queryByRole("heading", { name })?.closest("section") ?? null;

describe("SessionDetails", () => {
  it("変更したファイルを押すと、そのファイルのプレビューを開く", async () => {
    const onPreviewFile = vi.fn();
    renderDetails({ onPreviewFile });
    await userEvent.click(within(part(/^Changed files/)!).getByRole("button", { name: /order\.go.*3 added, 1 removed/ }));
    expect(onPreviewFile).toHaveBeenCalledWith("/work/pelican/order.go");
  });

  it("ファイルを読めないセッションでは、変更したファイルを押せない行で出す", () => {
    renderDetails({ onPreviewFile: undefined });
    expect(within(part(/^Changed files/)!).queryByRole("button")).toBeNull();
    expect(screen.getByText("/work/pelican/order.go")).toBeVisible();
  });

  it("Claude Code の会話が無いセッションでは、変更したファイルの節を出さない", () => {
    renderDetails({ changedFiles: null });
    expect(part(/^Changed files/)).toBeNull();
  });

  it("前の発言を読み切っていないときは、数えた範囲を書く", () => {
    renderDetails({ earlierUnread: true });
    expect(screen.getByText("Counts only what the chat has loaded")).toBeVisible();
  });

  it("ローカルシェルでは、ポート転送の節を出さない", () => {
    renderDetails({ forwards: null });
    expect(part(/^Port forwarding/)).toBeNull();
  });

  it("開けなかったポート転送は、理由を文で添える", () => {
    renderDetails({ forwards: [{ id: "pf-1", kind: "local", listen: "127.0.0.1:5173", to: "localhost:5173", problem: "address_in_use", temporary: true }] });
    const forwarding = within(part(/^Port forwarding/)!);
    expect(forwarding.getByText("The local port is already in use.")).toBeVisible();
    expect(forwarding.queryByText(/address_in_use/)).toBeNull();
  });

  it("開けているポート転送には、理由を添えない", () => {
    renderDetails();
    expect(within(part(/^Port forwarding/)!).queryByText(/could not be started/)).toBeNull();
  });

  it("作業フォルダが分からないときは、その節を出さない", () => {
    renderDetails({ directory: "" });
    expect(part(/^Working directory/)).toBeNull();
  });
});
