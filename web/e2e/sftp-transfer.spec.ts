import { changeDisplayLanguage, expect, openApplication, openSection, test } from "./support/environment";
import { chooseEntryOnPhone, connectSFTPHost, moveRightSFTPTabLeft, openSecondSFTPPane, sftpHostPicker, sftpTabStrip } from "./support/sftp";
import { waitForStillScreen } from "./support/screen";

test("keeps a chunked SFTP upload visible while another section is open", async ({ page, installation }) => {
  test.setTimeout(process.env.SSHC_VISUAL_DIR === undefined ? 30_000 : 180_000);
  let releaseFirstChunk: (() => void) | undefined;
  const firstChunkGate = new Promise<void>((resolve) => { releaseFirstChunk = resolve; });
  let offset = 0;
  let chunks = 0;
  const uploadState = (id: string, path: string, size: number) => ({
    id,
    path,
    offset,
    size,
    expectedRevision: "absent",
    completedRanges: offset === 0 ? [] : [{ offset: 0, length: offset }],
    parallelism: 1,
    chunkBytes: 32 << 20,
  });

  await page.route("**/api/v1/sftp/*/space**", (route) => route.fulfill({ json: {
    path: new URL(route.request().url()).searchParams.get("path") ?? "/",
    availableBytes: "1073741824",
    totalBytes: "2147483648",
  } }));
  await page.route("**/api/v1/sftp/bastion/entries**", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ path: "/large", entries: [
      {
        name: "app", path: "/large/app", type: "directory", size: 0,
        modifiedAt: "2026-08-26T07:48:00Z", mode: "0755", revision: "app-v1",
      },
      {
        name: "archives", path: "/large/archives", type: "directory", size: 0,
        modifiedAt: "2026-08-21T11:20:00Z", mode: "0750", revision: "archives-v1",
      },
      {
        name: "project", path: "/large/project", type: "directory", size: 0,
        modifiedAt: "2026-08-31T10:49:00Z", mode: "0755", revision: "project-v1",
      },
      {
        name: "shared-datasets", path: "/large/shared-datasets", type: "directory", size: 0,
        modifiedAt: "2026-08-29T03:28:00Z", mode: "0775", revision: "shared-v1",
      },
      {
        name: "notes.txt", path: "/large/notes.txt", type: "file", size: 2048,
        modifiedAt: "2026-08-27T03:00:00Z", mode: "0644", revision: "notes-v1",
      },
    ] }),
  }));
  await page.route("**/api/v1/sftp/nas/entries**", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ path: "/data", entries: [
      {
        name: "backups", path: "/data/backups", type: "directory", size: 0,
        modifiedAt: "2026-08-30T08:24:00Z", mode: "0750", revision: "backups-v1",
      },
      {
        name: "exports", path: "/data/exports", type: "directory", size: 0,
        modifiedAt: "2026-08-31T02:10:00Z", mode: "0755", revision: "exports-v1",
      },
      {
        name: "manifest.json", path: "/data/manifest.json", type: "file", size: 8192,
        modifiedAt: "2026-08-31T05:12:00Z", mode: "0640", revision: "manifest-v1",
      },
    ] }),
  }));
  await page.route("**/api/v1/sftp/compare**", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      leftPath: "/large",
      rightPath: "/data",
      entries: [
        {
          relativePath: "project",
          status: "left_only",
          left: {
            name: "project", path: "/large/project", type: "directory", size: 0,
            modifiedAt: "2026-08-31T10:49:00Z", mode: "0755", revision: "project-v1",
          },
        },
        {
          relativePath: "manifest.json",
          status: "right_only",
          right: {
            name: "manifest.json", path: "/data/manifest.json", type: "file", size: 8192,
            modifiedAt: "2026-08-31T05:12:00Z", mode: "0640", revision: "manifest-v1",
          },
        },
        {
          relativePath: "notes.txt",
          status: "different",
          left: {
            name: "notes.txt", path: "/large/notes.txt", type: "file", size: 2048,
            modifiedAt: "2026-08-27T03:00:00Z", mode: "0644", revision: "notes-v1",
          },
          right: {
            name: "notes.txt", path: "/data/notes.txt", type: "file", size: 4096,
            modifiedAt: "2026-08-30T03:00:00Z", mode: "0644", revision: "notes-v2",
          },
        },
      ],
    }),
  }));
  await page.route("**/api/v1/sftp/bastion/text**", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      entry: {
        name: "notes.txt", path: "/large/notes.txt", type: "file", size: 2048,
        modifiedAt: "2026-08-27T03:00:00Z", mode: "0644", revision: "notes-v1",
      },
      contents: "SFTP modal editor preview\n",
      revision: "notes-v1",
    }),
  }));
  await page.route("**/api/v1/sftp/bastion/preview**", (route) => route.fulfill({
    status: 415,
    contentType: "application/problem+json",
    body: JSON.stringify({ code: "sftp_preview_type", message: "Text preview uses the text endpoint." }),
  }));
  await page.route("**/api/v1/sftp/bastion/uploads/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const id = url.pathname.split("/").at(-1) ?? "upload";
    if (url.pathname.endsWith("/complete")) {
      await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ path: "/large.bin", bytes: offset, revision: "done" }) });
      return;
    }
    if (request.method() === "POST") {
      const body = request.postDataJSON() as { path: string; size: number };
      if (body.path.endsWith("/broken.bin")) {
        await route.fulfill({
          status: 502,
          contentType: "application/problem+json",
          body: JSON.stringify({ code: "sftp_failed", message: "request rejected" }),
        });
        return;
      }
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(uploadState(id, body.path, body.size)) });
      return;
    }
    if (request.method() === "PATCH") {
      if (chunks++ === 0) await firstChunkGate;
      offset += request.postDataBuffer()?.byteLength ?? 0;
      const total = Number(url.searchParams.get("total"));
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(uploadState(id, url.searchParams.get("path") ?? "", total)) });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ changed: true }) });
  });

  await openApplication(page, installation);
  await openSection(page, "SFTP");
  await connectSFTPHost(page, "bastion");
  await page.locator('input[type="file"]:not([webkitdirectory])').first().setInputFiles({
    name: "large.bin",
    mimeType: "application/octet-stream",
    buffer: Buffer.alloc((2 << 20) + 17, 0x61),
  });
  const transferManager = page.getByRole("region", { name: "Transfer Manager" });
  await expect(transferManager.getByText("1 transferring", { exact: true })).toBeVisible();
  // Queuing the upload opened the manager by itself.
  await expect(transferManager.getByRole("button", { name: "Collapse Transfer Manager" })).toBeVisible();
  await expect(page.getByText("Transferring…")).toBeVisible();
  const fileListBounds = await page.getByRole("table").boundingBox();
  const transferManagerBounds = await page.getByRole("region", { name: "Transfer Manager" }).boundingBox();
  expect(transferManagerBounds?.y).toBeGreaterThan(fileListBounds?.y ?? Number.POSITIVE_INFINITY);
  await transferManager.getByRole("button", { name: "Collapse Transfer Manager" }).click();
  await expect(transferManager.getByText("large.bin", { exact: true })).toHaveCount(0);
  await transferManager.getByRole("button", { name: "Expand Transfer Manager" }).click();
  await expect(transferManager.getByText("large.bin", { exact: true })).toHaveCount(1);

  await openSection(page, "Connections");
  const sftpNavigation = page.getByRole("link", { name: "SFTP", exact: true });
  await expect(sftpNavigation.locator("[data-sftp-transfer-indicator]"))
    .toHaveAttribute("title", "1 active");
  await expect(page.getByRole("button", { name: "1 active" })).toHaveCount(0);
  await openSection(page, "SFTP");
  await expect(page.getByText("Transferring…")).toBeVisible();
  const reloadBastion = async () => {
    await connectSFTPHost(page, "nas");
    await connectSFTPHost(page, "bastion");
    await expect(page.getByRole("button", { name: "project", exact: true })).toBeVisible();
  };
  await reloadBastion();
  await expect(page.getByRole("button", { name: "notes.txt" })).toBeVisible();
  const project = page.getByRole("button", { name: "project", exact: true });
  await project.click();
  await expect(project).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Parent directory" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Download" })).toBeVisible();
  await page.getByRole("checkbox", { name: "Select notes.txt" }).click();
  await expect(page.getByRole("button", { name: "Actions for 2 selected items" })).toBeEnabled();
  await page.getByRole("button", { name: "Actions for 2 selected items" }).click();
  await expect(page.getByRole("menuitem", { name: "Rename" })).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Clear selection" }).click();

  const visualDirectory = process.env.SSHC_VISUAL_DIR;
  if (visualDirectory !== undefined) {
    await transferManager.getByRole("button", { name: "Collapse Transfer Manager" }).click();
    await page.screenshot({ path: `${visualDirectory}/sftp-polish-desktop-en.png`, fullPage: true });
    await transferManager.getByRole("button", { name: "Expand Transfer Manager" }).click();
    await page.screenshot({ path: `${visualDirectory}/transfer-manager-en.png`, fullPage: true });
    await transferManager.getByRole("button", { name: "Collapse Transfer Manager" }).click();
    await changeDisplayLanguage(page, "ja");
    await reloadBastion();
    await page.getByRole("button", { name: "project", exact: true }).click();
    await page.evaluate(async () => { await document.fonts.ready; });
    await page.screenshot({ path: `${visualDirectory}/sftp-polish-desktop-ja.png`, fullPage: true });
    const japaneseTransferManager = page.getByRole("region", { name: "転送マネージャー" });
    await japaneseTransferManager.getByRole("button", { name: "転送マネージャーを展開" }).click();
    await page.screenshot({ path: `${visualDirectory}/transfer-manager-ja.png`, fullPage: true });
    await japaneseTransferManager.getByRole("button", { name: "転送マネージャーを折りたたむ" }).click();
    await openSecondSFTPPane(page, "新しいタブ", "nas");
    const secondTabs = sftpTabStrip(page, "右ペインのタブ");
    await expect(secondTabs.getByRole("tab")).toHaveCount(1);
    const secondPane = page.getByLabel("2つ目のリモートペイン");
    await expect(secondTabs.getByRole("tab", { name: /^nas:/ })).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("[data-sftp-pane-tabs]").nth(1).getByRole("button", { name: "新しいタブ" })).toBeVisible();
    await expect(secondPane.getByRole("button", { name: "backups" })).toBeVisible();
    await expect(page.getByRole("button", { name: "ここでターミナルを開く" })).toHaveCount(2);
    await page.screenshot({ path: `${visualDirectory}/sftp-two-pane-desktop.png`, fullPage: true });
    const projectRow = page.getByLabel("1つ目のリモートペイン").getByRole("button", { name: "project", exact: true })
      .locator("xpath=ancestor::*[@draggable='true'][1]");
    await projectRow.dragTo(secondPane.getByRole("tabpanel").getByLabel(/現在のリモートフォルダへ/));
    const remoteTransfer = page.getByRole("dialog", { name: "1件をnasへ転送しますか？" });
    await expect(remoteTransfer).toBeVisible();
    await expect(remoteTransfer.getByRole("button", { name: "ここへコピー" })).toBeVisible();
    await expect(remoteTransfer.getByRole("button", { name: "ここへ移動" })).toBeVisible();
    await page.screenshot({ path: `${visualDirectory}/sftp-remote-drag-ja.png`, fullPage: true });
    await remoteTransfer.getByRole("button", { name: "キャンセル" }).click();
    await page.getByRole("button", { name: "フォルダを比較", exact: true }).click();
    const compareDialog = page.getByRole("dialog", { name: "フォルダを比較" });
    await expect(compareDialog.getByText("bastionのみ", { exact: true })).toBeVisible();
    await expect(compareDialog.getByText("nasのみ", { exact: true })).toBeVisible();
    await expect(compareDialog.getByText("変更あり", { exact: true })).toBeVisible();
    await page.screenshot({ path: `${visualDirectory}/sftp-compare-ja.png`, fullPage: true });
    await compareDialog.getByRole("button", { name: "キャンセル" }).click();
    await changeDisplayLanguage(page, "en");
    const englishFirstPane = page.getByLabel("First remote pane");
    const englishSecondPane = page.getByLabel("Second remote pane");
    await expect(await sftpHostPicker(page, englishSecondPane)).toHaveAttribute("data-value", "nas");
    await connectSFTPHost(page, "bastion", englishFirstPane);
    await connectSFTPHost(page, "nas", englishSecondPane);
    await page.getByRole("button", { name: "Compare directories", exact: true }).click();
    const englishCompareDialog = page.getByRole("dialog", { name: "Compare directories" });
    await expect(englishCompareDialog.getByText("bastion only", { exact: true })).toBeVisible();
    await page.screenshot({ path: `${visualDirectory}/sftp-compare-en.png`, fullPage: true });
    await englishCompareDialog.getByRole("button", { name: "Cancel" }).click();
    await page.screenshot({ path: `${visualDirectory}/sftp-two-pane-desktop-en.png`, fullPage: true });
    await moveRightSFTPTabLeft(page);
    await expect(page.getByLabel("Second remote pane")).toHaveCount(0);
    await reloadBastion();
    await page.getByRole("button", { name: "project", exact: true }).click();
    await page.screenshot({ path: `${visualDirectory}/sshc-v0.16.1-transfer-manager-desktop.png`, fullPage: true });
    await page.locator("button[data-value]:visible").first().click();
    await expect(page.getByRole("dialog", { name: "Choose a connection" })).toBeVisible();
    await page.screenshot({ path: `${visualDirectory}/sshc-v0.16.1-sftp-host-picker-desktop.png`, fullPage: true });
    await page.keyboard.press("Escape");
    const primaryFileArea = page.getByLabel("Upload files or folders to the current remote directory").first();
    const listWidth = (await primaryFileArea.boundingBox())?.width;
    await page.getByRole("button", { name: "notes.txt" }).dblclick();
    const detailsDialog = page.getByRole("dialog", { name: "Details for notes.txt" });
    await expect(detailsDialog).toBeVisible();
    await expect.poll(async () => (await primaryFileArea.boundingBox())?.width).toBe(listWidth);
    await expect(detailsDialog.getByText("SFTP modal editor preview")).toBeVisible();
    await expect(detailsDialog.getByRole("button", { name: "Edit file" })).toBeVisible();
    await expect(detailsDialog.getByRole("button", { name: "Download" })).toBeVisible();
    await expect(detailsDialog.getByRole("button", { name: "Rename" })).toBeVisible();
    const detailsBounds = await detailsDialog.boundingBox();
    expect(detailsBounds?.y).toBeGreaterThanOrEqual(0);
    expect(detailsBounds?.height).toBeLessThanOrEqual(page.viewportSize()?.height ?? 0);
    await waitForStillScreen(page);
    await page.screenshot({ path: `${visualDirectory}/sftp-details-desktop.png`, fullPage: true });
    await detailsDialog.getByRole("button", { name: "Close" }).click();
    await page.getByRole("button", { name: "project", exact: true }).click();
    await openSecondSFTPPane(page, "New tab", "Local");
    await page.setViewportSize({ width: 360, height: 800 });
    const mobileTabs = sftpTabStrip(page, "File tabs");
    await expect(mobileTabs.getByRole("tab", { name: /^Local:/ })).toBeVisible();
    await mobileTabs.getByRole("tab", { name: /^bastion:/ }).first().click();
    await expect(page.getByRole("tablist")).toHaveCount(1);
    await expect(page.locator('[aria-label="First remote pane"]')).toBeVisible();
    await expect(page.locator('[aria-label="Second remote pane"]')).toBeHidden();
    await expect(page.getByRole("separator", { name: "Resize the panes" })).toHaveCount(0);
    await page.getByRole("button", { name: "Compare directories", exact: true }).click();
    const compareTabs = page.getByRole("dialog", { name: "Choose tabs to compare" });
    await expect(compareTabs.getByRole("combobox")).toHaveCount(2);
    await compareTabs.getByRole("button", { name: "Compare", exact: true }).click();
    const mobileComparison = page.getByRole("dialog", { name: "Compare directories" });
    await expect(mobileComparison.getByRole("row", { name: /project/ })).toContainText(/ only/);
    await mobileComparison.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("list", { name: "File list" })).toBeVisible();
    await chooseEntryOnPhone(page.getByRole("tabpanel"), "project");
    await page.getByRole("button", { name: "Actions for project" }).click();
    await expect(page.getByRole("menuitem", { name: "Download" })).toBeInViewport();
    await page.keyboard.press("Escape");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `${visualDirectory}/sshc-v0.16.1-transfer-manager-mobile.png`, fullPage: true });
    await page.getByRole("tabpanel").locator('input[type="file"]:not([webkitdirectory])').setInputFiles({
      name: "broken.bin",
      mimeType: "application/octet-stream",
      buffer: Buffer.from("broken"),
    });
    await expect(page.getByText(/Upload failed: broken\.bin/)).toBeVisible();
    await changeDisplayLanguage(page, "ja");
    // スマホの幅では、アップロードを積むと転送マネージャーが開く。閉じているときだけ開く。
    const mobileTransferManager = page.getByRole("dialog", { name: "転送マネージャー" });
    if (!(await mobileTransferManager.isVisible())) await page.getByRole("button", { name: "転送マネージャーを展開" }).click();
    await expect(mobileTransferManager).toBeVisible();
    await expect(mobileTransferManager.getByRole("separator")).toHaveCount(0);
    await expect(mobileTransferManager.getByText("失敗", { exact: true })).toBeVisible();
    await mobileTransferManager.getByRole("button", { name: "broken.binの詳細を表示" }).click();
    await expect(mobileTransferManager.getByText("SFTPの操作に失敗しました。", { exact: true })).toBeVisible();
    await mobileTransferManager.getByRole("button", { name: "転送キューの操作" }).click();
    await expect(page.getByRole("menuitem", { name: "すべてキャンセル" })).toBeInViewport();
    await expect(page.getByRole("menuitem", { name: "失敗項目を一覧から削除" })).toBeInViewport();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `${visualDirectory}/transfer-manager-actions-mobile-ja.png`, fullPage: true });
    await page.keyboard.press("Escape");
    await mobileTransferManager.getByRole("button", { name: "一覧から削除" }).click();
    await expect(mobileTransferManager.getByText("broken.bin", { exact: true })).toHaveCount(0);
    await mobileTransferManager.getByRole("button", { name: "転送マネージャーを閉じる" }).click();
    await changeDisplayLanguage(page, "en");
    await page.locator("button[data-value]:visible").first().click();
    await expect(page.getByRole("dialog", { name: "Choose a connection" })).toBeVisible();
    await page.screenshot({ path: `${visualDirectory}/sshc-v0.16.1-sftp-host-picker-mobile.png`, fullPage: true });
    await page.keyboard.press("Escape");
  }

  releaseFirstChunk?.();
  await expect.poll(() => offset).toBeGreaterThan(0);
  expect(chunks).toBeGreaterThanOrEqual(1);
});
