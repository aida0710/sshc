import { execFileSync } from "node:child_process";
import { createPublicKey } from "node:crypto";
import { copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { clickAndAwait, expect, openSection, test, openApplication } from "./support/environment";
import { createGroups, groupList } from "./support/groups";
import { openKeyCreation } from "./support/keys";

// defaultKeyType は、種類を選ばずに作成した鍵の、公開鍵の行の先頭に書かれる種類である。
const defaultKeyType = "ecdsa-sha2-nistp384";

// rsaNumbers は、ssh-rsaの公開鍵（base64）から、法と指数を取り出す。どの欄も、4バイトの長さと、その長さの中身が並ぶ。
function rsaNumbers(encoded: string): { n: string; e: string } {
  const blob = Buffer.from(encoded, "base64");
  const fields: Buffer[] = [];
  for (let at = 0; at < blob.length;) {
    const length = blob.readUInt32BE(at);
    fields.push(blob.subarray(at + 4, at + 4 + length));
    at += 4 + length;
  }
  return { n: fields[2]!.toString("base64url"), e: fields[1]!.toString("base64url") };
}

test("hands a generated private key to one connection exactly once", async ({
  page,
  installation,
}) => {
  await openApplication(page, installation);
  await openSection(page, "Keys");
  await openKeyCreation(page);
  await page.getByLabel("File name").fill("id_handoff_connection");
  await page.getByLabel(/Create without a passphrase/).check();
  expect(await clickAndAwait(page, "Create key", { path: "/api/v1/keys" })).toBe(201);

  await page.getByRole("button", { name: "Assign to a connection" }).click();
  await page
    .getByRole("navigation", { name: "Connections" })
    .getByRole("button", { name: "bastion", exact: true })
    .click();
  const key = page.getByLabel("SSH private key");
  await expect(key.getByRole("option", { name: /id_handoff_connection/ })).toHaveJSProperty(
    "selected",
    true,
  );
  await expect(page.getByText(/staged for this connection/)).toBeVisible();
  expect(await clickAndAwait(page, "Save", { path: "/api/v1/connections", method: "PATCH" })).toBe(200);
  expect(await installation.read("config")).toContain("IdentityFile ~/.ssh/id_handoff_connection");

  await page
    .getByRole("navigation", { name: "Connections" })
    .getByRole("button", { name: "nas", exact: true })
    .click();
  await expect(page.getByLabel("SSH private key")).toHaveValue("");
  await expect(page.getByText(/staged for this connection/)).toHaveCount(0);
});

test("preloads a generated public key only on the requested server workflow", async ({
  page,
  installation,
}) => {
  // ~/.ssh の最初の公開鍵（名前の順）は、渡された鍵とは別のものにしておく。
  await installation.write(
    "id_another.pub",
    "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIDCl0pXo+XohbTKwe3KeLjooZpC7lbbGsVOtwNHCUD1L another@fixture\n",
  );
  await openApplication(page, installation);
  await openSection(page, "Keys");
  await openKeyCreation(page);
  await page.getByLabel("File name").fill("id_handoff_server");
  await page.getByLabel(/Create without a passphrase/).check();
  expect(await clickAndAwait(page, "Create key", { path: "/api/v1/keys" })).toBe(201);

  await page.getByRole("button", { name: "Install on a server" }).click();
  await expect(page).toHaveURL(/\/install-key$/);
  const picker = page.getByLabel("Public key from ~/.ssh");
  await expect(picker.getByRole("option", { name: /^id_handoff_server\.pub/ })).toHaveJSProperty("selected", true);
  await expect(page.getByLabel("Public key line")).toHaveValue(new RegExp(`^${defaultKeyType} `));

  // 渡された鍵は一度だけ使い、次に開いたときは ~/.ssh の最初の公開鍵を選ぶ。
  await openSection(page, "Keys");
  await openSection(page, "Install Key on Server");
  await expect(picker.getByRole("option", { name: /^id_another\.pub/ })).toHaveJSProperty("selected", true);
  await expect(page.getByLabel("Public key line")).toHaveValue(/another@fixture$/);
});

test("lists generated keys and reveals one only after an explicit confirmation", async ({
  page,
  installation,
}) => {
  await openApplication(page, installation);
  await openSection(page, "Keys");
  await expect(page.getByRole("heading", { name: "No keys yet" })).toBeVisible();
  await expect(
    page.getByRole("table", { name: "Files classified by content and permissions" }),
  ).toHaveCount(0);

  await openKeyCreation(page);

  await page.getByLabel("File name").fill("id_e2e");
  await page.getByRole("textbox", { name: "Passphrase" }).fill("end-to-end-passphrase");
  expect(await clickAndAwait(page, "Create key", { path: "/api/v1/keys" })).toBe(201);

  const row = page.getByRole("row", { name: /id_e2e\b/ }).first();
  await expect(row).toBeVisible();
  // The public half goes with its private key: no row of its own, and listed in the key's details, which
  // choosing the key opens.
  await expect(page.getByRole("button", { name: "id_e2e.pub", exact: true })).toHaveCount(0);
  await row.getByRole("button", { name: "id_e2e", exact: true }).click();
  const details = page.getByRole("complementary", { name: "Key details" });
  await expect(details).toContainText(process.platform === "win32" ? "0666" : "0600");
  await expect(details).toContainText("id_e2e.pub");
  expect(await installation.read("id_e2e.pub")).toContain(`${defaultKeyType} `);

  await expect(page.locator("body")).not.toContainText("BEGIN OPENSSH PRIVATE KEY");

  await row.getByRole("button", { name: /^Actions for / }).click();
  await page.getByRole("menuitem", { name: "Show private key" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute("aria-modal", "true");
  await expect(dialog.locator('pre[aria-label="Private key"]')).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("BEGIN OPENSSH PRIVATE KEY");
  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    await page.screenshot({ path: `${process.env.SSHC_VISUAL_DIR}/private-key-confirmation-modal.png`, fullPage: true });
  }

  await dialog.getByRole("button", { name: "Show private key" }).click();
  await expect(dialog.locator('pre[aria-label="Private key"]')).toContainText(
    "BEGIN OPENSSH PRIVATE KEY",
  );

  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(page.locator("body")).not.toContainText("BEGIN OPENSSH PRIVATE KEY");

  expect(await page.evaluate(() => Object.keys(window.localStorage))).toEqual(["sshc.browser.registration.v1"]);
  expect(await page.evaluate(() => Object.keys(window.sessionStorage).sort())).toEqual(
    ["sshc.remote-session.run-target.v1", "sshc.session.csrf"],
  );
  expect(await page.evaluate(() => window.sessionStorage.getItem("sshc.remote-session.run-target.v1"))).toBe("");
  expect(await page.evaluate(() => document.cookie)).toBe("");
});

test("stores an encrypted key passphrase from the key row and shows only its name afterwards", async ({
  page,
  installation,
}) => {
  const passphrase = "e2e key phrase that must leave the DOM";
  await openApplication(page, installation);
  await openSection(page, "Keys");
  await openKeyCreation(page);
  await page.getByLabel("File name").fill("id_saved_phrase");
  await page.getByRole("textbox", { name: "Passphrase" }).fill(passphrase);
  expect(await clickAndAwait(page, "Create key", { path: "/api/v1/keys" })).toBe(201);

  const row = page.getByRole("row", { name: /id_saved_phrase\b/ }).first();
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: /^Actions for / }).click();
  await page.getByRole("menuitem", { name: "Save passphrase" }).click();
  await page.getByLabel("Passphrase name").fill("saved-e2e-key");
  await page.getByLabel("Passphrase value", { exact: true }).fill(passphrase);
  const assigned = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/v1/credentials/key_passphrase/assign" &&
      response.request().method() === "PUT",
  );
  await page.getByRole("button", { name: "Save and use for this key" }).click();
  expect((await assigned).status()).toBe(200);

  await expect(page.getByLabel("Passphrase value", { exact: true })).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(passphrase);
  await openSection(page, "Key passphrases");
  const passphrases = page.getByRole("region", { name: "Key passphrases" });
  await expect(passphrases).toContainText("saved-e2e-key");
  // The row names the keys the passphrase belongs to.
  await expect(passphrases.getByRole("article", { name: "saved-e2e-key" })).toContainText("id_saved_phrase");
  await expect(page.locator("body")).not.toContainText(passphrase);

  await openSection(page, "Keys");
  const assignedRow = page.getByRole("row", { name: /id_saved_phrase\b/ }).first();
  await assignedRow.getByRole("button", { name: /^Actions for / }).click();
  await page.getByRole("menuitem", { name: "Rename or move" }).click();
  await page.getByLabel("Name", { exact: true }).fill("id_saved_phrase_renamed");
  expect(await clickAndAwait(page, "Rename or move the key", { path: "/api/v1/keys/" })).toBe(200);

  await openSection(page, "Key passphrases");
  await expect(passphrases).toContainText("id_saved_phrase_renamed");
  await expect(passphrases).not.toContainText(/\bid_saved_phrase\b(?!_renamed)/);
});

test("offers agent registration and refuses it honestly when no agent is reachable", async ({
  page,
  installation,
}) => {
  await openApplication(page, installation);
  await openSection(page, "Keys");

  await openKeyCreation(page);

  await page.getByLabel("File name").fill("id_agent");
  await page.getByRole("textbox", { name: "Passphrase" }).fill("end-to-end-passphrase");
  expect(await clickAndAwait(page, "Create key", { path: "/api/v1/keys" })).toBe(201);

  const row = page.getByRole("row", { name: /id_agent\b/ }).first();
  await expect(row).toBeVisible();

  await row.getByRole("button", { name: /^Actions for / }).click();
  const register = page.getByRole("menuitem", { name: "Add to ssh-agent" });
  await expect(register).toBeVisible();
  await expect(register).toBeDisabled();
  await expect(page.getByText(/This process cannot connect to ssh-agent/)).toBeVisible();
});

test("renames a key and carries every directive that named it", async ({ page, installation }) => {
  await installation.write(
    "conf.d/20-rename.conf",
    "Host renamed\n\tIdentityFile ~/.ssh/id_rename\n\tCertificateFile %d/.ssh/id_rename.pub\n",
  );
  await openApplication(page, installation);
  await openSection(page, "Keys");

  await openKeyCreation(page);

  await page.getByLabel("File name").fill("id_rename");
  await page.getByRole("textbox", { name: "Passphrase" }).fill("end-to-end-passphrase");
  expect(await clickAndAwait(page, "Create key", { path: "/api/v1/keys" })).toBe(201);

  const row = page.getByRole("row", { name: /id_rename\b/ }).first();
  await row.getByRole("button", { name: /^Actions for / }).click();
  await page.getByRole("menuitem", { name: "Rename or move" }).click();
  await page.getByLabel("Name", { exact: true }).fill("id_renamed");
  expect(await clickAndAwait(page, "Rename or move the key", { path: "/api/v1/keys/" })).toBe(200);

  expect(await installation.read("id_renamed.pub")).toContain(`${defaultKeyType} `);
  expect(await installation.read("conf.d/20-rename.conf")).toBe(
    "Host renamed\n\tIdentityFile ~/.ssh/id_renamed\n\tCertificateFile %d/.ssh/id_renamed.pub\n",
  );
  await expect(page.getByText("IdentityFile ~/.ssh/id_rename → ~/.ssh/id_renamed")).toBeVisible();
});

test("refuses a rename whose destination is taken, and writes nothing", async ({
  page,
  installation,
}) => {
  await openApplication(page, installation);
  await openSection(page, "Keys");

  await openKeyCreation(page);

  await page.getByLabel("File name").fill("id_first");
  await page.getByRole("textbox", { name: "Passphrase" }).fill("end-to-end-passphrase");
  expect(await clickAndAwait(page, "Create key", { path: "/api/v1/keys" })).toBe(201);

  await openKeyCreation(page);

  await page.getByLabel("File name").fill("id_second");
  await page.getByRole("textbox", { name: "Passphrase" }).fill("end-to-end-passphrase");
  expect(await clickAndAwait(page, "Create key", { path: "/api/v1/keys" })).toBe(201);

  const before = await installation.read("id_first");
  const row = page.getByRole("row", { name: /id_first\b/ }).first();
  await row.getByRole("button", { name: /^Actions for / }).click();
  await page.getByRole("menuitem", { name: "Rename or move" }).click();
  await page.getByLabel("Name", { exact: true }).fill("id_second");
  expect(await clickAndAwait(page, "Rename or move the key", { path: "/api/v1/keys/" })).toBe(409);

  await expect(page.getByRole("alert")).toContainText("already exists");
  expect(await installation.read("id_first")).toBe(before);
  expect(await installation.read("id_second.pub")).toContain(`${defaultKeyType} `);
});

test("says why the engine refused to change a key, and changes nothing", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Keys");
  await openKeyCreation(page);
  await page.getByLabel("File name").fill("id_refused");
  await page.getByRole("textbox", { name: "Passphrase" }).fill("end-to-end-passphrase");
  expect(await clickAndAwait(page, "Create key", { path: "/api/v1/keys" })).toBe(201);
  const before = await installation.read("id_refused");
  const actions = page.getByRole("row", { name: /id_refused\b/ }).first().getByRole("button", { name: /^Actions for / });

  await actions.click();
  await page.getByRole("menuitem", { name: "Change passphrase" }).click();
  await page.getByLabel("Current passphrase", { exact: true }).fill("not the passphrase");
  await page.getByLabel("New passphrase", { exact: true }).fill("another-passphrase");
  expect(await clickAndAwait(page, "Change passphrase", { path: "/api/v1/keys/" })).toBe(403);
  await expect(page.getByLabel("Current passphrase", { exact: true })).toHaveAccessibleDescription(/This passphrase is wrong/);

  await actions.click();
  await page.getByRole("menuitem", { name: "Rename or move" }).click();
  expect(await clickAndAwait(page, "Rename or move the key", { path: "/api/v1/keys/" })).toBe(400);
  await expect(page.getByText(/The name and the group are the same as now/)).toBeVisible();
  expect(await installation.read("id_refused")).toBe(before);
});

test("says that a key without a passphrase needs no current one", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Keys");
  await openKeyCreation(page);
  await page.getByLabel("File name").fill("id_open");
  await page.getByLabel(/Create without a passphrase/).check();
  expect(await clickAndAwait(page, "Create key", { path: "/api/v1/keys" })).toBe(201);

  await page.getByRole("row", { name: /id_open\b/ }).first().getByRole("button", { name: /^Actions for / }).click();
  await page.getByRole("menuitem", { name: "Change passphrase" }).click();
  await page.getByLabel("Current passphrase", { exact: true }).fill("not needed");
  await page.getByLabel("New passphrase", { exact: true }).fill("another-passphrase");
  expect(await clickAndAwait(page, "Change passphrase", { path: "/api/v1/keys/" })).toBe(422);
  await expect(page.getByLabel("Current passphrase", { exact: true })).toHaveAccessibleDescription(/This key is not encrypted/);

  await page.getByLabel("New passphrase", { exact: true }).fill("another-passphrase");
  expect(await clickAndAwait(page, "Change passphrase", { path: "/api/v1/keys/" })).toBe(200);
});

test("creates an RSA key of the size chosen from the list", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Keys");
  await openKeyCreation(page);
  await page.getByLabel("Algorithm").selectOption({ label: "RSA 4096" });
  await page.getByLabel("File name").fill("id_large");
  await page.getByLabel(/Create without a passphrase/).check();
  expect(await clickAndAwait(page, "Create key", { path: "/api/v1/keys" })).toBe(201);

  const [type, encoded] = (await installation.read("id_large.pub")).split(" ");
  expect(type).toBe("ssh-rsa");
  const publicKey = createPublicKey({ key: { kty: "RSA", ...rsaNumbers(encoded!) }, format: "jwk" });
  expect(publicKey.asymmetricKeyDetails?.modulusLength).toBe(4096);
});

test("says why a key was not created next to the button that was pressed, on a phone too", async ({ page, installation }) => {
  await page.setViewportSize({ width: 412, height: 842 });
  await openApplication(page, installation);
  await page.goto(new URL("/keys", page.url()).href);
  await openKeyCreation(page);
  const form = page.getByRole("form", { name: "Create a key" });
  const submit = form.getByRole("button", { name: "Create key" });

  await submit.click();
  await expect(form.getByText("Enter a file name.")).toBeInViewport();
  await expect(form.getByText(/Enter a passphrase, or turn on/)).toBeInViewport();

  await form.getByLabel("File name").fill("config");
  await form.getByLabel(/Create without a passphrase/).check();
  await submit.click();
  await expect(form.getByText(/OpenSSH or sshc uses the name config/)).toBeInViewport();

  await installation.write("id_taken", "not a key\n");
  await form.getByLabel("File name").fill("id_taken");
  await submit.click();
  await expect(form.getByText(/A file with this name already exists/)).toBeInViewport();
  expect(await installation.read("id_taken")).toBe("not a key\n");
});

test("says in view why an action chosen on a key far down the list failed", async ({ page, installation }) => {
  await page.setViewportSize({ width: 412, height: 842 });
  // 一覧を長くするための鍵は、1つの秘密鍵を名前だけ変えて並べる。操作する鍵だけ、公開鍵と対で作る。
  const ssh = join(installation.home, ".ssh");
  const createKey = (name: string) => execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "pelican", "-f", join(ssh, name)]);
  createKey("id_pelican_10");
  createKey("id_pelican_39");
  for (let number = 11; number < 39; number += 1) {
    await copyFile(join(ssh, "id_pelican_10"), join(ssh, `id_pelican_${number}`));
  }
  await page.route("**/api/v1/keys/*/public", (route) => route.fulfill({
    status: 500, contentType: "application/json", body: JSON.stringify({ code: "operation_failed", message: "not in this test" }),
  }));
  await openApplication(page, installation);
  await page.goto(new URL("/keys", page.url()).href);
  await page.getByRole("button", { name: "Actions for id_pelican_39", exact: true }).click();
  await page.getByRole("menuitem", { name: "Show public key" }).click();
  await expect(page.getByText("The public key could not be read.")).toBeInViewport();
});

test("moves several chosen keys into a folder at once", async ({ page, installation }) => {
  await installation.write("conf.d/30-bulk.conf", "Host bulk\n\tIdentityFile ~/.ssh/id_bulk_a\n");
  await openApplication(page, installation);

  await createGroups(page, ["archive"]);

  await openSection(page, "Keys");
  for (const name of ["id_bulk_a", "id_bulk_b"]) {
    await openKeyCreation(page);
    await page.getByLabel("File name").fill(name);
    await page.getByRole("textbox", { name: "Passphrase" }).fill("end-to-end-passphrase");
    expect(await clickAndAwait(page, "Create key", { path: "/api/v1/keys" })).toBe(201);
  }

  await page.getByRole("checkbox", { name: "Choose id_bulk_a" }).check();
  await page.getByRole("checkbox", { name: "Choose id_bulk_b" }).check();
  await page.getByRole("combobox", { name: "Move into" }).selectOption("archive");
  expect(await clickAndAwait(page, "Move", { path: "/api/v1/keys/" })).toBe(200);

  await expect(page.getByText("Moved 2.")).toBeVisible();
  expect(await installation.read("keys/archive/id_bulk_a.pub")).toContain(`${defaultKeyType} `);
  expect(await installation.read("keys/archive/id_bulk_b.pub")).toContain(`${defaultKeyType} `);
  expect(await installation.read("conf.d/30-bulk.conf")).toBe(
    "Host bulk\n\tIdentityFile ~/.ssh/keys/archive/id_bulk_a\n",
  );
});

// work/ci は、親の work を宣言していない入れ子のフォルダである。
for (const folder of ["archive", "work/ci"]) {
  test(`makes the key folder ${folder} a group, and then moves a key into it`, async ({ page, installation }) => {
    const ssh = join(installation.home, ".ssh");
    await mkdir(join(ssh, "keys", folder), { recursive: true, mode: 0o700 });
    for (const path of [`keys/${folder}/id_filed`, "id_loose"]) {
      execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "pelican", "-f", join(ssh, path)]);
    }
    const loosePublicKey = await installation.read("id_loose.pub");
    await openApplication(page, installation);
    await openSection(page, "Keys");
    const folders = page.getByRole("navigation", { name: "Key folders" });
    await expect(folders.getByRole("button", { name: `${folder}, 1` })).toBeVisible();

    expect(await clickAndAwait(page, "Make it a group", { path: "/api/v1/config/save" })).toBe(200);

    await expect(folders.getByRole("button", { name: "Make it a group" })).toHaveCount(0);
    expect(await installation.read("config")).toContain(`Include connections/${folder}/*.conf\n`);
    await page.getByRole("checkbox", { name: "Choose id_loose" }).check();
    await page.getByRole("combobox", { name: "Move into" }).selectOption(folder);
    expect(await clickAndAwait(page, "Move", { path: "/api/v1/keys/" })).toBe(200);
    await expect(folders.getByRole("button", { name: `${folder}, 2` })).toBeVisible();
    expect(await installation.read(`keys/${folder}/id_loose.pub`)).toBe(loosePublicKey);

    // グループにしたあとに、対応の要る注意をConnectionsに残さない。
    await openSection(page, "Connections");
    await expect(groupList(page).getByRole("button", { name: folder, exact: true })).toBeVisible();
    await expect(groupList(page).getByText(/^Folder checks/)).toHaveCount(0);
  });
}

test("shows one folder at a time", async ({ page, installation }) => {
  await openApplication(page, installation);
  await createGroups(page, ["archive"]);

  await openSection(page, "Keys");
  for (const name of ["id_kept", "id_filed"]) {
    await openKeyCreation(page);
    await page.getByLabel("File name").fill(name);
    await page.getByRole("textbox", { name: "Passphrase" }).fill("end-to-end-passphrase");
    expect(await clickAndAwait(page, "Create key", { path: "/api/v1/keys" })).toBe(201);
  }
  await page.getByRole("checkbox", { name: "Choose id_filed" }).check();
  await page.getByRole("combobox", { name: "Move into" }).selectOption("archive");
  expect(await clickAndAwait(page, "Move", { path: "/api/v1/keys/" })).toBe(200);

  await page.getByRole("button", { name: /^archive,/ }).click();

  await expect(page.getByRole("row", { name: /id_filed/ }).first()).toBeVisible();
  await expect(page.getByRole("row", { name: /id_kept/ })).toHaveCount(0);
});

// A row that is not chosen yet: choosing it inside dragstart put the chosen keys' bar above the table, which moved the
// row from under the pointer, and the browser cancelled the drag. page.mouse then waits for a drag that never comes.
test("moves a key by dragging its row onto a group's folder", async ({ page, installation }) => {
  await openApplication(page, installation);
  await createGroups(page, ["lab"]);
  await openSection(page, "Keys");
  await openKeyCreation(page);
  await page.getByLabel("File name").fill("id_lab");
  await page.getByRole("textbox", { name: "Passphrase" }).fill("end-to-end-passphrase");
  expect(await clickAndAwait(page, "Create key", { path: "/api/v1/keys" })).toBe(201);
  await page.getByRole("button", { name: "Close", exact: true }).first().click();

  const row = await page.locator("tr[draggable=true]").first().boundingBox();
  const folder = await page.getByRole("navigation", { name: "Key folders" }).getByRole("button", { name: "lab, 0" }).boundingBox();
  if (row === null || folder === null) throw new Error("the row or the folder has no box on the screen");
  await page.mouse.move(row.x + row.width * 0.3, row.y + row.height / 2);
  await page.mouse.down();
  await page.mouse.move(row.x + row.width * 0.3 + 12, row.y + row.height / 2 + 12, { steps: 4 });
  await expect(page.getByText("1 selected")).toHaveCount(0);
  await page.mouse.move(folder.x + folder.width / 2, folder.y + folder.height / 2, { steps: 4 });
  const [response] = await Promise.all([
    page.waitForResponse((candidate) => candidate.url().includes("/api/v1/keys/") && candidate.request().method() === "POST"),
    page.mouse.up(),
  ]);
  expect(response.status()).toBe(200);

  await expect.poll(() => installation.read("keys/lab/id_lab.pub").then(() => true, () => false)).toBe(true);
});
