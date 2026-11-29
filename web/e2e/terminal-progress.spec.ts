import { expect, openApplication, openSection, test } from "./support/environment";
import { waitForStillScreen } from "./support/screen";

const connecting = {
  id: "proxy-jump-progress",
  kind: "ssh", workspaceId: "default",
  alias: "jade-moon07-node01-tunnel",
  title: "jade-moon07-node01-tunnel",
  startedAt: "2026-08-28T00:00:00Z",
  state: "connecting",
  problem: "",
  progress: {
    phase: "authenticating",
    alias: "mesa-jumphost",
    hostName: "192.0.2.10",
    user: "ops",
    hop: 1,
    hops: 2,
  },
  forwards: [],
};

test("shows the current ProxyJump hop while SSH is authenticating", async ({ page, installation }) => {
  await page.route("**/api/v1/terminal/sessions**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/stream")) {
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ streamTicket: "proxy-jump-progress" }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ sessions: [connecting], maxSessions: 12 }),
    });
  });
  await page.routeWebSocket("**/terminal/stream?**", () => {});

  await openApplication(page, installation);
  await openSection(page, "Terminal");

  // Shown in the sidebar row, in place of the destination, and in the terminal pane.
  const status = "authenticating with mesa-jumphost · 1/2";
  await expect(page.locator("[data-session-status-text]", { hasText: status })).toBeVisible();
  await expect(page.locator("main").getByText(status)).toBeVisible();

  const visualDirectory = process.env.SSHC_VISUAL_DIR;
  if (visualDirectory !== undefined) {
    await page.screenshot({ path: `${visualDirectory}/sshc-terminal-progress-desktop.png`, fullPage: true });
    await page.setViewportSize({ width: 360, height: 800 });
    await waitForStillScreen(page);
    await page.screenshot({ path: `${visualDirectory}/sshc-terminal-progress-mobile.png`, fullPage: true });
  }
});
