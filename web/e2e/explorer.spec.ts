import { appendCodeFieldText, codeField, codeFieldLines, pageAlert } from "./support/codeField";
import { clickAndAwait, expect, openSection, test, openApplication } from "./support/environment";

test("shows the Include hierarchy and edits an included file", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Config");

  await expect(page.getByRole("heading", { name: "Include hierarchy" })).toBeVisible();
  await expect(page.getByRole("button", { name: "config", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "conf.d/10-home.conf" })).toBeVisible();

  await page.getByRole("button", { name: "conf.d/10-home.conf" }).click();
  const editor = codeField(page, /File text/);
  await expect(codeFieldLines(editor)).toContainText('UnknownFutureDirective some "quoted value" 3');

  await appendCodeFieldText(editor, "Host printer\n\tHostName 198.51.100.30\n");
  expect(await clickAndAwait(page, "Save", { path: "/api/v1/config/save" })).toBe(200);

  const after = await installation.read("conf.d/10-home.conf");
  expect(after).toContain('UnknownFutureDirective some "quoted value" 3');
  expect(after).toContain("Host printer");
  expect(after).toContain("Host nas");
});

test("どこからもIncludeされていないファイルを作ると、画面を離れて戻っても一覧から開いて編集できる", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Config");
  await expect(page.getByRole("button", { name: "conf.d/10-home.conf" })).toBeVisible();
  await expect(page.getByText(/^Files not included/)).toHaveCount(0);

  await page.getByRole("button", { name: "Create file", exact: true }).click();
  await page.getByLabel("New file path").fill("drafts/30-lab.conf");
  expect(await clickAndAwait(page, "Create", { path: "/api/v1/config/save" })).toBe(200);
  await expect(codeField(page, /File text.*drafts\/30-lab\.conf/)).toBeVisible();

  await openSection(page, "Connections");
  await openSection(page, "Config");
  await expect(codeField(page, /File text — config\./)).toBeVisible();
  const unincludedFiles = page.locator("details").filter({ hasText: "Files not included: 1" });
  await unincludedFiles.getByRole("button", { name: "drafts/30-lab.conf" }).click();

  const editor = codeField(page, /File text.*drafts\/30-lab\.conf/);
  await appendCodeFieldText(editor, "Host dunlin\n\tHostName 192.0.2.6\n");
  expect(await clickAndAwait(page, "Save", { path: "/api/v1/config/save" })).toBe(200);
  expect(await installation.read("drafts/30-lab.conf")).toContain("Host dunlin");
});

test("Includeされていないファイルを、~/.ssh/configの差分を確かめてからIncludeに追加すると、Include階層に移る", async ({ page, installation }) => {
  await installation.write("drafts/30-lab.conf", "Host dunlin\n\tHostName 192.0.2.6\n");
  const entryBefore = await installation.read("config");
  await openApplication(page, installation);
  await openSection(page, "Config");
  await page.getByRole("button", { name: "drafts/30-lab.conf" }).click();

  await page.getByRole("button", { name: "Actions for drafts/30-lab.conf" }).click();
  await page.getByRole("menuitem", { name: "Add to Include" }).click();
  await expect(page.getByText("+ Include drafts/30-lab.conf", { exact: true })).toBeVisible();
  expect(await installation.read("config")).toBe(entryBefore);

  expect(await clickAndAwait(page, "Save", { path: "/api/v1/config/save" })).toBe(200);
  await expect(page.getByText(/^Files not included/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "drafts/30-lab.conf", exact: true })).toBeVisible();
  expect(await installation.read("config")).toBe(
    entryBefore.replace("Include conf.d/*.conf\n", "Include conf.d/*.conf\nInclude drafts/30-lab.conf\n"),
  );

  await openSection(page, "Connections");
  await expect(page.getByRole("main").getByText("dunlin", { exact: true }).filter({ visible: true }).first()).toBeVisible();
});

test("keeps long conditional Include paths inside the hierarchy pane", async ({
  page,
  installation,
}) => {
  const pattern = "connections/dunlin/high-performance-computing/*.conf";
  await installation.write(
    "config",
    `Host mado-office-with-a-long-condition\n\tInclude ${pattern}\n`,
  );
  await installation.write(
    "connections/dunlin/high-performance-computing/mado-office.conf",
    "Host compute\n\tHostName 198.51.100.42\n",
  );
  await page.setViewportSize({ width: 1024, height: 800 });
  await openApplication(page, installation);
  await openSection(page, "Config");

  const includePattern = page.getByText(pattern, { exact: true });
  await expect(includePattern).toBeVisible();
  await expect(page.getByText("inside Host mado-office-with-a-long-condition", { exact: true })).toBeVisible();
  const card = includePattern.locator("..");
  expect(
    await card.evaluate((element) => element.scrollWidth - element.clientWidth),
    "the Include card has horizontal overflow",
  ).toBeLessThanOrEqual(0);
  const [patternBox, cardBox] = await Promise.all([includePattern.boundingBox(), card.boundingBox()]);
  expect(patternBox).not.toBeNull();
  expect(cardBox).not.toBeNull();
  if (patternBox !== null && cardBox !== null) {
    expect(patternBox.x + patternBox.width).toBeLessThanOrEqual(cardBox.x + cardBox.width + 0.5);
  }
});

test("renames an included file and carries the Include that named it", async ({
  page,
  installation,
}) => {
  await installation.write(
    "config",
    (await installation.read("config")).replace(
      "Include conf.d/*.conf",
      "Include conf.d/*.conf\nInclude work/lon.conf",
    ),
  );
  await installation.write("work/lon.conf", "Host lon\n\tHostName 198.51.100.7\n");

  await openApplication(page, installation);
  await openSection(page, "Config");
  await page.getByRole("button", { name: "work/lon.conf" }).click();

  await page.getByRole("button", { name: "Actions for work/lon.conf" }).click();
  await page.getByRole("menuitem", { name: "Rename file" }).click();
  await page.getByLabel("New path").fill("work/london.conf");
  expect(await clickAndAwait(page, "Rename", { path: "/api/v1/config/save" })).toBe(200);

  expect(await installation.read("work/london.conf")).toBe("Host lon\n\tHostName 198.51.100.7\n");
  const entry = await installation.read("config");
  expect(entry).toContain("Include work/london.conf");
  expect(entry).not.toContain("Include work/lon.conf");
  expect(entry).toContain("# Managed by hand since 2019. Do not reformat.");
  expect(entry).toContain("Include conf.d/*.conf");
  expect(entry).toContain("HostName=203.0.113.10");
});

test("deletes a file after a confirmation and offers it back in History", async ({
  page,
  installation,
}) => {
  await installation.write(
    "config",
    (await installation.read("config")).replace(
      "Include conf.d/*.conf",
      "Include conf.d/*.conf\nInclude work/lon.conf",
    ),
  );
  await installation.write("work/lon.conf", "Host lon\n\tHostName 198.51.100.7\n");

  await openApplication(page, installation);
  await openSection(page, "Config");
  await page.getByRole("button", { name: "work/lon.conf" }).click();

  await page.getByRole("button", { name: "Actions for work/lon.conf" }).click();
  await page.getByRole("menuitem", { name: "Delete file" }).click();
  expect(await clickAndAwait(page, "Delete it", { path: "/api/v1/config/save" })).toBe(200);

  await expect
    .poll(async () => {
      try {
        await installation.read("work/lon.conf");
        return "still there";
      } catch {
        return "gone";
      }
    })
    .toBe("gone");
  expect(await installation.read("config")).not.toContain("work/lon.conf");

  await openSection(page, "History");
  await expect(page.getByText("work/lon.conf").first()).toBeVisible();
});

test("makes a directory and removes it", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Config");

  const chooseAction = async (action: string) => {
    await page.getByRole("button", { name: "Actions for config" }).click();
    await page.getByRole("menuitem", { name: action }).click();
  };
  const path = page.getByLabel("Directory path");

  await chooseAction("Create directory");
  await path.fill("conf.d/eu");
  expect(await clickAndAwait(page, "Create", { path: "/api/v1/config/save" })).toBe(200);
  await expect(path).toBeHidden();

  await chooseAction("Delete directory");
  await path.fill("conf.d/eu");
  expect(await clickAndAwait(page, "Delete", { path: "/api/v1/config/save" })).toBe(200);

  await chooseAction("Delete directory");
  await path.fill("conf.d/eu");
  expect(await clickAndAwait(page, "Delete", { path: "/api/v1/config/save" })).toBe(404);
  await expect(pageAlert(page)).toBeVisible();
});

test("改行コードが混在するファイルは、開いただけでは未保存にならず、足した行のほかを変えずに保存する", async ({ page, installation }) => {
  const opened = "Host r100\n\tUser aida\r\n\tPort 22\n";
  await installation.write("conf.d/10-home.conf", opened);
  await openApplication(page, installation);
  await openSection(page, "Config");

  await page.getByRole("button", { name: "conf.d/10-home.conf" }).click();
  const editor = codeField(page, /File text.*conf\.d\/10-home\.conf/);
  await expect(codeFieldLines(editor)).toContainText("Host r100");
  await expect(page.getByText("Unsaved changes", { exact: true })).toHaveCount(0);

  await appendCodeFieldText(editor, "# x\n");
  expect(await clickAndAwait(page, "Save", { path: "/api/v1/config/save" })).toBe(200);
  expect(await installation.read("conf.d/10-home.conf")).toBe(`${opened}# x\n`);
});
