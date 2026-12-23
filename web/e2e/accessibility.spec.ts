import AxeBuilder from "@axe-core/playwright";
import { expect, openApplication, test } from "./support/environment";

async function expectNoSeriousAccessibilityViolations(page: Parameters<typeof openApplication>[0]) {
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    // 設定の画面のターミナルの見本と、配色のカードの小さな見本は、配色の色をそのまま描く。どんな色でも描く。
    .exclude("[data-terminal-preview]")
    .exclude("[data-palette-sample]")
    .analyze();
  const violations = result.violations
    .filter((violation) => violation.impact === "serious" || violation.impact === "critical")
    .map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      targets: violation.nodes.map((node) => node.target.join(" ")),
    }));
  expect(violations).toEqual([]);
}

test("primary pages have no serious automated accessibility violations", async ({ page, installation }) => {
  await openApplication(page, installation);

  await expectNoSeriousAccessibilityViolations(page);
  // Within the page: the address of the installation carries the sign-in in its fragment, so a path added to it opens Home again.
  for (const path of ["/connections", "/files", "/menu", "/settings/terminal", "/about", "/licenses"]) {
    await page.evaluate((target) => {
      window.history.pushState(null, "", target);
      window.dispatchEvent(new PopStateEvent("popstate"));
    }, path);
    // Connections opens on its list of servers (connectionRoute).
    const shownPath = path === "/connections" ? "/connections/servers" : path;
    await expect(page).toHaveURL(new RegExp(`${shownPath}$`));
    await expect(page.locator("main")).toBeVisible();
    // A section's code loads on the first visit, and a placeholder holds its place until then.
    await expect(page.locator(".sshc-skeleton")).toHaveCount(0);
    await expectNoSeriousAccessibilityViolations(page);
  }
});

test("接続先の並ぶコマンドパレットに、重大なアクセシビリティの違反が無い", async ({ page, installation }) => {
  await installation.write("config", "Host pelican\n  HostName 192.0.2.10\n");
  await openApplication(page, installation);
  await page.getByRole("button", { name: "Search everything" }).click();
  const palette = page.getByRole("dialog");
  await expect(palette.getByRole("button", { name: "Open connection settings for pelican" })).toBeVisible();

  await expectNoSeriousAccessibilityViolations(page);
});
