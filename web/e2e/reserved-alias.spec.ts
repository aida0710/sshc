import { expect, openApplication, openSection, test } from "./support/environment";
import { connectSFTPHost } from "./support/sftp";

// /api/v1/sftp/local/…、/api/v1/sftp/media/…、/api/v1/sftp/media-tickets/… は、接続名を入れる段にある固定のルートである。
test("a new connection cannot take the name of a fixed SFTP route", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Connections");
  await page.getByRole("button", { name: "Add connection" }).click();
  const form = page.getByRole("form", { name: "New connection" });

  await form.getByLabel("Connection name").fill("media");
  await form.getByLabel("Connection name").blur();
  await expect(form.getByText("sshc uses the name media inside SFTP, so a connection cannot have it. Enter a different name.")).toBeVisible();

  await form.getByLabel("Connection name").fill("media-01");
  await form.getByLabel("Connection name").blur();
  await expect(form.getByText(/inside SFTP/)).toHaveCount(0);
});

test("a connection written by hand with such a name says why SFTP cannot open it, and asks the engine for nothing", async ({ page, installation }) => {
  await installation.write("config", `${await installation.read("config")}\nHost local\n\tHostName dunlin.example\n\tUser ops\n`);
  const asked: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/v1/sftp/local/")) asked.push(request.url());
  });
  await openApplication(page, installation);
  await openSection(page, "SFTP");
  await connectSFTPHost(page, "local");

  await expect(page.getByRole("tabpanel")).toContainText("sshc uses this connection's name inside SFTP, so its files cannot be opened. Rename the connection in Connections.");
  expect(asked).toEqual([]);
});
