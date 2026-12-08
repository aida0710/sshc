import { mkdir } from "node:fs/promises";
import { expect, openApplication, openSection, test, openLocalShell } from "./support/environment";
import { metadataSchemaVersion } from "./support/settings";
import { reportProgramWorking, terminalKeyboard } from "./support/terminal";

test("shows OS icons and editable paste and close dialogs with synthetic connections", async ({ page, context, installation }) => {
  test.skip(process.platform === "win32", "printf escape sequences are POSIX shell syntax");
  const hosts = [
    ["demo-amazon", "amazonlinux"], ["demo-fedora", "fedora"], ["demo-ubuntu", "ubuntu"], ["demo-redhat", "redhat"], ["demo-debian", "debian"],
    ["demo-macos", "macos"], ["demo-windows", "windows"], ["demo-unknown", ""],
  ];
  await installation.write("config", hosts.map(([alias]) => `Host ${alias}\n  HostName 192.0.2.10\n  User demo\n`).join("\n"));
  await installation.write("sshc/metadata.json", JSON.stringify({ schemaVersion: metadataSchemaVersion, hosts: hosts.map(([alias, os]) => ({ identity: { path: "config", alias }, os })) }));
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openApplication(page, installation);
  for (const name of ["Amazon Linux", "Fedora", "Ubuntu", "Red Hat Enterprise Linux", "Debian", "macOS", "Windows", "OS unknown"]) {
    await expect(page.getByRole("img", { name, exact: true })).toBeVisible();
  }
  await expect(page.getByRole("img", { name: "Ubuntu", exact: true })).toHaveCSS("width", "34px");
  await expect(page.getByRole("img", { name: "Ubuntu", exact: true }).locator("span").first()).toHaveCSS("width", "20px");
  const dir = process.env.SSHC_UI_VISUAL_DIR;
  if (dir !== undefined) {
    await mkdir(dir, { recursive: true });
    await page.screenshot({ path: `${dir}/home-os-icons-monochrome.png`, fullPage: true });
  }
  await openSection(page, "Connections");
  const connectionList = page.getByRole("navigation", { name: "Connections", exact: true });
  for (const name of ["Amazon Linux", "Fedora", "Ubuntu", "Red Hat Enterprise Linux", "Debian", "macOS", "Windows", "OS unknown"]) {
    await expect(connectionList.getByRole("img", { name, exact: true })).toBeVisible();
  }
  const connectionsDir = process.env.SSHC_CONNECTIONS_VISUAL_DIR;
  if (connectionsDir !== undefined) {
    await mkdir(connectionsDir, { recursive: true });
    await page.screenshot({ path: `${connectionsDir}/connections-os-icons.png`, fullPage: true });
  }
  await openLocalShell(page);
  await expect(page.getByRole("region", { name: /^Terminal for / })).toContainText(/[$#%>]/);
  await page.evaluate(() => navigator.clipboard.writeText("echo example-one\necho example-two\n"));
  await terminalKeyboard(page).focus();
  await page.keyboard.press("Control+Shift+V");
  const editor = page.getByRole("textbox", { name: "Edit paste" });
  await editor.fill("echo edited-example\necho second-example\n");
  if (dir !== undefined && process.env.SSHC_UI_HOME_ONLY !== "1") await page.screenshot({ path: `${dir}/editable-paste.png`, fullPage: true });
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  // 確かめるのは、作業中のプログラムがあるセッションを閉じるときだけである。
  await reportProgramWorking(page);
  const row = page.getByRole("list", { name: "Open sessions" }).getByRole("listitem").first();
  await row.getByRole("button", { name: /^Close / }).click();
  await expect(page.getByRole("button", { name: "Keep it open" })).toBeFocused();
  if (dir !== undefined && process.env.SSHC_UI_HOME_ONLY !== "1") await page.screenshot({ path: `${dir}/close-dialog-focus.png`, fullPage: true });
});
