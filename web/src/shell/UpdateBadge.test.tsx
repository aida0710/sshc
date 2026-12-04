import { act, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { UpdateBadge } from "./UpdateBadge";
import type { UpdateStatus } from "../api/update";
import type { UpdateApi } from "../api/update";

function buildApi(status: UpdateStatus, overrides: Partial<UpdateApi> = {}): UpdateApi {
  return { checkUpdate: vi.fn(), updateStatus: vi.fn().mockResolvedValue(status), previewUpdate: vi.fn(), startUpdate: vi.fn(), updateLog: vi.fn(), ...overrides };
}

describe("UpdateBadge", () => {
  it("loads update information after the browser session becomes ready", async () => {
    const api = buildApi({ current: "v1.0.0", latest: "v1.1.0", available: true, canUpdate: true });
    const { rerender } = render(<UpdateBadge api={api} current="v1.0.0" enabled={false} />);
    expect(api.updateStatus).not.toHaveBeenCalled();
    rerender(<UpdateBadge api={api} current="v1.0.0" enabled />);
    expect(await screen.findByRole("link", { name: "Update in About sshc" })).toBeVisible();
    expect(api.updateStatus).toHaveBeenCalledTimes(1);
  });

  it("sends an update to About, where it is confirmed and followed, instead of confirming it in the sidebar", async () => {
    const onNavigate = vi.fn((event: { preventDefault(): void }) => event.preventDefault());
    const api = buildApi({ current: "v1.0.0", latest: "v1.1.0", available: true, canUpdate: true });
    render(<UpdateBadge api={api} onNavigate={onNavigate} />);
    const link = await screen.findByRole("link", { name: "Update in About sshc" });
    expect(link).toHaveAttribute("href", "/about");
    link.click();
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.previewUpdate).not.toHaveBeenCalled();
  });

  it("leaves an update's progress to About while it is open, but still shows the result once", async () => {
    const running: UpdateStatus = { current: "v1.0.0", latest: "v1.1.0", available: true, job: { id: "job", target: "v1.1.0", state: "installing", problem: "" } };
    const api = buildApi(running);
    const { rerender } = render(<UpdateBadge api={api} showsProgressDialog={false} />);
    await waitFor(() => expect(api.updateStatus).toHaveBeenCalled());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    rerender(<UpdateBadge api={api} />);
    expect(await screen.findByRole("dialog", { name: "sshc update" })).toHaveTextContent("Updating to v1.1.0…");
  });
  it("shows the result of each engine's update once, however often the remote session is switched", async () => {
    // リモートセッションを切り替えると、画面はそのエンジンの最後の更新の結果を受け取る。
    const client = buildApi({ current: "v1.1.0", available: false, job: { id: "client-job", target: "v1.1.0", state: "succeeded", problem: "", installedVersion: "v1.1.0" } });
    const pelican = buildApi({ current: "v1.2.0", available: false, job: { id: "pelican-job", target: "v1.2.0", state: "succeeded", problem: "", installedVersion: "v1.2.0" } });
    const { rerender, unmount } = render(<UpdateBadge api={client} />);
    (await screen.findByRole("button", { name: "Close" })).click();
    rerender(<UpdateBadge api={pelican} />);
    (await screen.findByRole("button", { name: "Close" })).click();

    rerender(<UpdateBadge api={client} />);
    await screen.findByRole("link", { name: "Version v1.1.0" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    rerender(<UpdateBadge api={pelican} />);
    await screen.findByRole("link", { name: "Version v1.2.0" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    // 開き直したページでも、どちらの結果も出し直さない。
    unmount();
    render(<UpdateBadge api={client} />);
    await screen.findByRole("link", { name: "Version v1.1.0" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows the version and offers nothing when there is nothing newer", async () => {
    render(<UpdateBadge api={buildApi({ current: "0.1.0", available: false })} />);

    const version = await screen.findByRole("link", { name: "Version 0.1.0" });
    expect(version).toHaveTextContent("0.1.0");
    expect(version).toHaveAttribute("href", "/about");
  });

  it("links to the release", async () => {
    render(
      <UpdateBadge
        api={buildApi({
          current: "0.1.0",
          latest: "0.2.0",
          available: true,
          pageUrl: "https://github.com/aida0710/sshc/releases/tag/v0.2.0",
        })}
      />,
    );

    const link = await screen.findByRole("link", { name: /0\.2\.0 is available/ });
    expect(link).toHaveAttribute("href", "https://github.com/aida0710/sshc/releases/tag/v0.2.0");
  });

  it("keeps the notice of a newer release but links nowhere when the page is not sshc's release page", async () => {
    render(<UpdateBadge api={buildApi({
      current: "0.1.0", latest: "0.2.0", available: true, reason: "update_android_unsupported",
      pageUrl: "https://example.invalid/aida0710/sshc/releases/tag/v0.2.0",
    })} />);
    expect(await screen.findByText("0.2.0 is available")).toBeVisible();
    expect(screen.queryByRole("link", { name: /0\.2\.0 is available/ })).not.toBeInTheDocument();
  });

  it("leads an Android app to the release page once a newer release exists", async () => {
    render(<UpdateBadge api={buildApi({
      current: "0.1.0", latest: "0.2.0", available: true, reason: "update_android_unsupported",
      pageUrl: "https://github.com/aida0710/sshc/releases/tag/v0.2.0",
    })} />);
    const link = await screen.findByRole("link", { name: "0.2.0 is available. Open the release page" });
    expect(link).toHaveAttribute("href", "https://github.com/aida0710/sshc/releases/tag/v0.2.0");
  });

  it("shows only the version on an Android app that is the latest", async () => {
    render(<UpdateBadge api={buildApi({ current: "0.2.0", latest: "0.2.0", available: false, reason: "update_android_unsupported" })} />);
    await screen.findByRole("link", { name: /0\.2\.0/ });
    expect(screen.queryByRole("button", { name: "Toggle update notice" })).not.toBeInTheDocument();
  });

  it("keeps the engine version visible when the remote check cannot run", async () => {
    const api = buildApi({ current: "0.1.0", available: false }, {
      updateStatus: vi.fn().mockRejectedValue(new Error("update_check_failed")),
    });
    render(<UpdateBadge api={api} current="0.1.0" />);
    await waitFor(() => expect(api.updateStatus).toHaveBeenCalled());
    expect(screen.getByRole("link", { name: "Version 0.1.0" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Version 0.1.0" })).toHaveAttribute("href", "/about");
  });

  it("places the brand and an optional status indicator in the version row", async () => {
    render(
      <UpdateBadge
        api={buildApi({ current: "0.1.0", available: false })}
        leading={<span data-testid="brand" />}
        indicator={<span data-testid="indicator" />}
      />,
    );

    const version = await screen.findByRole("link", { name: "Version 0.1.0" });
    expect(screen.getByTestId("indicator").parentElement).toBe(version.parentElement);
    expect(screen.getByTestId("brand").parentElement).toBe(version.parentElement);
    expect(version.parentElement).toHaveClass("items-center");
  });
});

it("opens About independently from the update notice", async () => {
  const onNavigate = vi.fn((event: { preventDefault(): void }) => event.preventDefault());
  const api = buildApi({ current: "v1.0.0", latest: "v1.1.0", available: true });
  render(<UpdateBadge api={api} onNavigate={onNavigate} />);
  const link = await screen.findByRole("link", { name: "Version v1.0.0" });
  expect(link).toHaveAttribute("href", "/about");
  link.click();
  expect(onNavigate).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "Toggle update notice" })).toHaveAttribute("aria-expanded", "true");
});

it("rereads cached releases hourly while the page remains open and stops after unmount", async () => {
  vi.useFakeTimers();
  try {
    const api = buildApi({ current: "v1.0.0", available: false });
    const { unmount } = render(<UpdateBadge api={api} />);
    await act(async () => {});
    vi.mocked(api.updateStatus).mockResolvedValue({ current: "v1.0.0", latest: "v1.1.0", available: true, pageUrl: "https://github.com/aida0710/sshc/releases/tag/v1.1.0" });
    await act(async () => vi.advanceTimersByTimeAsync(60 * 60 * 1000 - 1));
    expect(api.updateStatus).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(api.updateStatus).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("link", { name: /v1.1.0 is available/ })).toBeVisible();
    expect(api.checkUpdate).not.toHaveBeenCalled();
    unmount();
    await act(async () => vi.advanceTimersByTimeAsync(60 * 60 * 1000));
    expect(api.updateStatus).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});
