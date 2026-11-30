import { pageAlert } from "./support/codeField";
import { waitForStillScreen } from "./support/screen";
import {
  changeDisplayLanguage,
  expect,
  openApplication,
  openSection,
  test,
} from "./support/environment";

test("checks an existing destination and verifies its shared key before saving", async ({
  page,
  installation,
}) => {
  let completed: Record<string, unknown> | undefined;
  const unconfigured = {
    configured: false,
    keyConfigured: false,
    locked: false,
    auto: { enabled: false, phase: "idle" },
    endpoint: "",
    bucket: "",
    path: "",
    region: "",
    synced: false,
    direction: "both",
  };
  await page.route("**/api/v1/sync**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/v1/sync" && request.method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(unconfigured),
      });
      return;
    }
    if (path === "/api/v1/sync/setup/check" && request.method() === "POST") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          state: "existing",
          historyPresent: true,
          checkedAt: "2026-08-26T12:00:00Z",
          etag: '"head-1"',
        }),
      });
      return;
    }
    if (path === "/api/v1/sync/setup" && request.method() === "PUT") {
      completed = request.postDataJSON();
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          status: {
            ...unconfigured,
            configured: true,
            keyConfigured: true,
            endpoint: "https://r2.example.test",
            bucket: "sshc",
            path: "team",
          },
        }),
      });
      return;
    }
    await route.continue();
  });

  await openApplication(page, installation);
  await openSection(page, "Sync");
  await page.getByLabel("Endpoint").fill("https://r2.example.test");
  await page.getByLabel("Bucket name").fill("sshc");
  await page.getByLabel("Path in the bucket").fill("team");
  await page.getByLabel("Access key ID").fill("AKID");
  await page.getByLabel("Secret access key", { exact: true }).fill("secret");
  await page.getByRole("button", { name: "Check connection" }).click();
  await expect(page.getByText("Existing sync data was found.")).toBeVisible();
  await expect(
    page.getByText(/actual snapshot will be decrypted/i),
  ).toBeVisible();
  await page
    .getByRole("textbox", { name: "Key", exact: true })
    .fill("AB12-CD34-EF56-GH78-JK90-MN12");
  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    await page.setViewportSize({ width: 360, height: 800 });
    const navigation = page.getByRole("button", { name: "Navigation" });
    if ((await navigation.getAttribute("aria-expanded")) === "true")
      await navigation.click();
    await waitForStillScreen(page);
    await page
      .getByText("Existing sync data was found.")
      .scrollIntoViewIfNeeded();
    await page.screenshot({
      path: `${process.env.SSHC_VISUAL_DIR}/sshc-v0.15.0-sync-setup-existing-mobile.png`,
    });
  }
  await page.getByRole("button", { name: "Verify and save" }).click();
  await expect
    .poll(() => completed)
    .toMatchObject({
      expectedState: "existing",
      expectedETag: '"head-1"',
      historyPresent: true,
      direction: "both",
      key: "AB12-CD34-EF56-GH78-JK90-MN12",
    });
  await expect(page.getByText("Manage sync settings")).toBeVisible();
});

test("shows push, preview, apply, persisted success, and a later failure as distinct results", async ({
  page,
  installation,
}) => {
  const summary = {
    createdAt: "2026-08-12T01:30:00Z",
    fileCount: 12,
    sourceBytes: 4_800_000,
    snapshotBytes: 1_900_000,
  };
  let lastOperation: Record<string, unknown> | undefined;
  let refusePush = false;
  let pushedMessage = "";
  let localChanges = true;
  let exclusionsDocument = "**/.DS_Store\n*.tmp\n*.lock\n";
  const status = () => ({
    configured: true,
    keyConfigured: true,
    locked: false,
    auto: { enabled: false, phase: "idle" },
    endpoint: "https://s3.example.invalid",
    bucket: "sshc",
    path: "",
    region: "auto",
    synced: lastOperation !== undefined,
    direction: "both",
    lastSyncedAt: lastOperation === undefined ? undefined : summary.createdAt,
    origin: lastOperation === undefined ? undefined : "origin-e2e",
    fileCount: lastOperation === undefined ? undefined : summary.fileCount,
    lastOperation,
  });

  await page.route("**/api/v1/sync**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/v1/sync" && request.method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(status()),
      });
      return;
    }
    if (path === "/api/v1/sync/bucket" && request.method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          checkedAt: "2026-08-25T02:10:00Z",
          localIsLive: false,
          historyTruncated: false,
          live: {
            key: "workspace.tar.gz.enc",
            size: 1_900_000,
            lastModified: "2026-08-25T02:09:00Z",
          },
          history: [
            {
              key: "snapshots/2026-08-25-020900-4f524947494e3031-aabbccddeeff0011-000001.tar.gz.enc",
              size: 1_900_000,
              lastModified: "2026-08-25T02:09:00Z",
            },
          ],
        }),
      });
      return;
    }
    if (path === "/api/v1/sync/history" && request.method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          checkedAt: "2026-08-25T02:10:00Z",
          historyTruncated: false,
          downloadTruncated: false,
          downloadedBytes: 5_700_000,
          skipped: 0,
          revisions: [
            {
              key: "snapshots/2026-08-25-020900-head.tar.gz.enc",
              revision: "b".repeat(64),
              parentRevision: "a".repeat(64),
              message: "Update config and production hosts",
              createdAt: "2026-08-25T02:09:00Z",
              origin: "device-head",
              fileCount: 12,
              size: 1_900_000,
              lastModified: "2026-08-25T02:09:00Z",
              relation: "head",
            },
            {
              key: "snapshots/2026-08-24-180000-parent.tar.gz.enc",
              revision: "a".repeat(64),
              message: "Add initial SSH workspace",
              createdAt: "2026-08-24T18:00:00Z",
              origin: "device-old",
              fileCount: 11,
              size: 1_800_000,
              lastModified: "2026-08-24T18:00:00Z",
              relation: "ancestor",
            },
          ],
        }),
      });
      return;
    }
    if (path === "/api/v1/sync/exclusions" && request.method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          document: exclusionsDocument,
          usingDefaults: true,
          candidates: [
            { path: "config", ignored: false },
            { path: "known_hosts", ignored: false },
            { path: "connections/work/server.conf", ignored: false },
            { path: "keys/work/server_key", ignored: false },
            { path: ".DS_Store", ignored: true },
            { path: "cache/session.tmp", ignored: true },
            { path: "sshc/.cli.mutation.lock", ignored: true },
          ],
        }),
      });
      return;
    }
    if (path === "/api/v1/sync/exclusions" && request.method() === "PUT") {
      exclusionsDocument = request.postDataJSON().document;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          document: exclusionsDocument,
          usingDefaults: false,
          candidates: [
            { path: "config", ignored: false },
            { path: "known_hosts", ignored: false },
          ],
        }),
      });
      return;
    }
    if (path === "/api/v1/sync/history/diff" && request.method() === "POST") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          added: ["connections/production.conf"],
          modified: ["config"],
          removed: ["connections/retired.conf"],
          downloadedBytes: 3_700_000,
        }),
      });
      return;
    }
    if (path === "/api/v1/sync/push" && request.method() === "POST") {
      if (refusePush) {
        await route.fulfill({
          status: 409,
          contentType: "application/problem+json",
          body: JSON.stringify({
            code: "sync_remote_moved",
            message: "request rejected",
          }),
        });
        return;
      }
      pushedMessage = request.postDataJSON().message ?? "";
      localChanges = false;
      const result = {
        summary,
        objectCount: 2,
        uploadedBytes: 3_800_000,
        completedAt: "2026-08-12T01:30:03Z",
        added: [],
        modified: ["config"],
        removed: [],
      };
      // 状態の lastOperation は SyncOperation の形で返す（engine と同じ）。push の結果の
      // added・modified・removed（ファイルの一覧）をそのまま入れると、画面は応答を
      // 不正として断り、push に失敗したように見える。
      lastOperation = {
        kind: "push",
        summary,
        objectCount: result.objectCount,
        uploadedBytes: result.uploadedBytes,
        completedAt: result.completedAt,
      };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ status: status(), result }),
      });
      return;
    }
    if (path === "/api/v1/sync/push" && request.method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          localChanges
            ? {
                message: "Update config",
                added: 1,
                modified: 1,
                removed: 0,
                paths: { added: ["config.d/edge"], modified: ["config"], removed: [] },
              }
            : {
                message: "Record current workspace",
                added: 0,
                modified: 0,
                removed: 0,
                paths: { added: [], modified: [], removed: [] },
              },
        ),
      });
      return;
    }
    if (path === "/api/v1/sync/pull" && request.method() === "POST") {
      const apply = request.postDataJSON().apply === true;
      const result = {
        applied: apply,
        summary,
        downloadedBytes: 1_900_000,
        completedAt: apply ? "2026-08-12T01:32:00Z" : "2026-08-12T01:31:00Z",
        remoteETag: '"sync-e2e-generation"',
        remoteRevision: "b".repeat(64),
        conflicts: [],
        written: ["config"],
        added: [],
        removed: [],
      };
      if (apply) {
        lastOperation = {
          kind: "apply",
          summary,
          downloadedBytes: result.downloadedBytes,
          written: 1,
          removed: 0,
          completedAt: result.completedAt,
        };
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(result),
      });
      return;
    }
    await route.continue();
  });

  await openApplication(page, installation);
  await openSection(page, "Sync");
  await expect(page.getByRole("button", { name: "Sync now" })).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "Review remote changes" }),
  ).toBeVisible();
  const visualDirectory = process.env.SSHC_VISUAL_DIR;
  if (visualDirectory !== undefined) {
    await waitForStillScreen(page);
    await page.screenshot({
      path: `${visualDirectory}/sync-desktop-en.png`,
      fullPage: true,
    });
    await page.getByText("Files to sync").click();
    await expect(page.getByPlaceholder("Search file names and paths")).toBeVisible();
    await page.screenshot({
      path: `${visualDirectory}/sync-exclusions-desktop-en.png`,
      fullPage: true,
    });
    await page.getByText("Files to sync").click();
    await changeDisplayLanguage(page, "ja");
    await page.locator("#sync-commit-message").fill("");
    await page.locator("#sync-commit-message").fill("設定を更新");
    await page.evaluate(async () => { await document.fonts.ready; });
    await page.screenshot({
      path: `${visualDirectory}/sync-desktop-ja.png`,
      fullPage: true,
    });
    await page.getByText("同期するファイル").click();
    await expect(page.getByPlaceholder("ファイル名・パスを検索")).toBeVisible();
    await page.screenshot({
      path: `${visualDirectory}/sync-exclusions-desktop-ja.png`,
      fullPage: true,
    });
    await page.getByText("同期するファイル").click();
    await changeDisplayLanguage(page, "en");
    await page.locator("#sync-commit-message").fill("");
    await page.locator("#sync-commit-message").fill("Update config");
    await page.screenshot({
      path: `${visualDirectory}/sshc-v0.16.1-sync-settings-collapsed.png`,
      fullPage: true,
    });
  }
  await page.getByText("Manage sync settings").click();
  const settingsPanel = page
    .locator("details")
    .filter({ hasText: "Manage sync settings" });
  await expect(
    settingsPanel.getByRole("heading", { name: "Bucket" }),
  ).toBeVisible();
  await expect(
    settingsPanel.getByRole("heading", { name: "Encryption key" }),
  ).toBeVisible();
  if (visualDirectory !== undefined) {
    await page.screenshot({
      path: `${visualDirectory}/sshc-v0.16.1-sync-settings-expanded.png`,
      fullPage: true,
    });
  }
  await page.getByText("Details and history").click();
  const datedHistory = page.getByText("Dated history · 1");
  await expect(datedHistory).toBeVisible();
  // A label reads as it is written, as on the other pages, and is not set in capitals.
  await expect(datedHistory).toHaveCSS("text-transform", "none");
  const differs = page.getByText("The remote generation differs");
  await expect(differs).toBeVisible();
  // The warning is as large as the facts around it; its colour and weight set it apart.
  await expect(differs).toHaveCSS("font-size", await page.getByText("Showing the latest 1 of 1 entries.").evaluate((fact) => getComputedStyle(fact).fontSize));
  await expect(
    page.getByRole("heading", { name: "Encrypted revision history" }),
  ).toBeVisible();
  await expect(page.getByLabel("Commit message")).toHaveValue("Update config");
  await page.getByRole("button", { name: /aaaaaaaaaaaa.*ancestor/i }).click();
  await expect(page.getByText("Modified · 1")).toBeVisible();

  if (visualDirectory !== undefined) {
    await page.screenshot({
      path: `${visualDirectory}/sshc-v0.15.0-sync-desktop.png`,
      fullPage: true,
    });
    await page
      .getByRole("heading", { name: "Bucket status" })
      .scrollIntoViewIfNeeded();
    await page.screenshot({
      path: `${visualDirectory}/sshc-v0.15.0-sync-history-desktop.png`,
      fullPage: true,
    });
    await page.setViewportSize({ width: 360, height: 800 });
    await page
      .getByRole("heading", { name: "Remote sync" })
      .scrollIntoViewIfNeeded();
    await waitForStillScreen(page);
    await page.screenshot({
      path: `${visualDirectory}/sshc-v0.16.1-sync-mobile.png`,
      fullPage: true,
    });
    await page
      .getByRole("heading", { name: "Encrypted revision history" })
      .scrollIntoViewIfNeeded();
    await page.screenshot({
      path: `${visualDirectory}/sshc-v0.16.1-sync-history-mobile.png`,
      fullPage: true,
    });
    await page.getByText("Details and history").click();
    await page.setViewportSize({ width: 1280, height: 720 });
    await changeDisplayLanguage(page, "ja");
    await page.setViewportSize({ width: 360, height: 800 });
    await page.getByText("同期するファイル").click();
    await page.getByPlaceholder("ファイル名・パスを検索").fill("lock");
    await page
      .locator("main .h-full.overflow-y-auto")
      .first()
      .evaluate((element) => element.scrollTo({ top: 0 }));
    await page.screenshot({
      path: `${visualDirectory}/sync-exclusions-mobile-ja.png`,
      fullPage: true,
    });
    await page.getByText("同期するファイル").click();
    await page.setViewportSize({ width: 1280, height: 720 });
    await changeDisplayLanguage(page, "en");
  }
  await page.getByRole("button", { name: "Push this machine's settings" }).click();
  expect(pushedMessage).toBe("Update config");
  await expect(page.getByRole("heading", { name: "This push" })).toBeVisible();
  await expect(
    page.getByText("S3 transfer 3.8 MB (2 objects, history + live)"),
  ).toBeVisible();
  await expect(
    page.getByText("There are no local changes to push."),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Push this machine's settings" }),
  ).toBeDisabled();
  if (visualDirectory !== undefined) {
    await page.getByLabel("Commit message").scrollIntoViewIfNeeded();
    await page.screenshot({
      path: `${visualDirectory}/sshc-v0.15.0-sync-no-changes-desktop.png`,
      fullPage: true,
    });
  }

  await page.getByRole("button", { name: "Check for changes" }).click();
  await expect(
    page.getByRole("heading", { name: "Pull preview" }),
  ).toBeVisible();
  await expect(
    page.getByText("Downloaded 1.9 MB · 4.8 MB after opening"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Apply the snapshot" }).click();
  await expect(
    page.getByRole("heading", { name: "Apply result" }),
  ).toBeVisible();
  await expect(
    page.getByText("Downloaded again for apply: 1.9 MB"),
  ).toBeVisible();

  localChanges = true;
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Previous success" }),
  ).toBeVisible();
  await page.getByText("Manage sync settings").click();
  refusePush = true;
  await page.getByRole("button", { name: "Push this machine's settings" }).click();
  await expect(pageAlert(page)).toContainText("update was cancelled");
  await expect(pageAlert(page)).toContainText(
    "cancelled before retrying",
  );
  await expect(
    page.getByRole("heading", { name: "Previous success" }),
  ).toBeVisible();
});

test("replaces the drafted commit message after Sync now, but keeps one typed by hand", async ({
  page,
  installation,
}) => {
  const status = {
    configured: true,
    keyConfigured: true,
    locked: false,
    auto: { enabled: false, phase: "idle" },
    endpoint: "https://s3.example.invalid",
    bucket: "sshc",
    path: "",
    region: "auto",
    synced: true,
    direction: "both",
  };
  const threeChanges = {
    message: "3 changes (+1 ~1 -1): config, known_hosts, and 1 more",
    added: 1,
    modified: 1,
    removed: 1,
    paths: { added: ["config"], modified: ["known_hosts"], removed: ["id_old"] },
  };
  const noChanges = { message: "Record current workspace", added: 0, modified: 0, removed: 0, paths: { added: [], modified: [], removed: [] } };
  let draft = threeChanges;
  await page.route("**/api/v1/sync**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const answer = (body: unknown) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (path === "/api/v1/sync" && request.method() === "GET") return answer(status);
    if (path === "/api/v1/sync/push" && request.method() === "GET") return answer(draft);
    if (path === "/api/v1/sync/now" && request.method() === "POST") {
      draft = noChanges;
      return answer(status);
    }
    if (path === "/api/v1/sync/bucket") return answer({ checkedAt: "2026-08-25T02:10:00Z", localIsLive: true, historyTruncated: false, history: [] });
    if (path === "/api/v1/sync/history") return answer({ revisions: [] });
    return route.continue();
  });

  await openApplication(page, installation);
  await openSection(page, "Sync");
  const message = page.locator("#sync-commit-message");
  await expect(message).toHaveValue(threeChanges.message);

  await page.getByRole("button", { name: "Sync now" }).click();

  await expect(message).toHaveValue(noChanges.message);
  await expect(page.getByText("There are no local changes to push.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Push this machine's settings" })).toBeDisabled();

  await message.fill("Rotate the deploy key");
  const nextDraftRead = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/v1/sync/push");
  await page.getByRole("button", { name: "Sync now" }).click();
  await nextDraftRead;

  await expect(message).toHaveValue("Rotate the deploy key");
});

test("reviews and accepts a diverged remote head on a receive-only machine", async ({
  page,
  installation,
}) => {
  const summary = {
    createdAt: "2026-08-30T04:40:00Z",
    fileCount: 24,
    sourceBytes: 8_200,
    snapshotBytes: 4_100,
  };
  let blocked = true;
  await page.route("**/api/v1/sync**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/v1/sync" && request.method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          configured: true,
          keyConfigured: true,
          locked: false,
          auto: blocked
            ? { enabled: false, phase: "blocked", detail: "remote_moved" }
            : { enabled: false, phase: "idle", at: "2026-08-30T04:42:00Z" },
          endpoint: "https://r2.example.test",
          bucket: "sshc-sync",
          path: "",
          region: "auto",
          synced: true,
          direction: "pull",
          lastSyncedAt: "2026-08-27T17:46:12Z",
          origin: "android-receiver",
          fileCount: 24,
        }),
      });
      return;
    }
    if (path === "/api/v1/sync/push" && request.method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          message: "受信専用",
          added: 0,
          modified: 0,
          removed: 0,
          paths: { added: [], modified: [], removed: [] },
        }),
      });
      return;
    }
    if (path === "/api/v1/sync/bucket" && request.method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          checkedAt: "2026-08-30T04:41:00Z",
          localIsLive: false,
          historyTruncated: false,
          live: {
            key: "workspace.tar.gz.enc",
            size: 4_100,
            lastModified: summary.createdAt,
          },
          history: [],
        }),
      });
      return;
    }
    if (path === "/api/v1/sync/history" && request.method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          checkedAt: "2026-08-30T04:41:00Z",
          historyTruncated: false,
          downloadTruncated: false,
          downloadedBytes: 4_100,
          skipped: 0,
          revisions: [],
        }),
      });
      return;
    }
    if (path === "/api/v1/sync/pull" && request.method() === "POST") {
      const body = request.postDataJSON();
      expect(body.acceptRemoteHead).toBe(true);
      expect(body.resolve).toBe("remote");
      if (body.apply === true) blocked = false;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          applied: body.apply === true,
          summary,
          downloadedBytes: 4_100,
          completedAt: "2026-08-30T04:42:00Z",
          remoteETag: '"remote-generation-2"',
          remoteRevision: "c".repeat(64),
          origin: "workstation-2",
          conflicts: [],
          written: ["config", "keys/work/server_key"],
          added: ["keys/work/server_key"],
          removed: [],
        }),
      });
      return;
    }
    await route.continue();
  });

  await page.setViewportSize({ width: 360, height: 800 });
  await openApplication(page, installation);
  await page.evaluate(() => {
    window.history.pushState(null, "", "/sync");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  const navigation = page.getByRole("button", { name: "Navigation" });
  if ((await navigation.getAttribute("aria-expanded")) === "true")
    await navigation.click();
  await waitForStillScreen(page);
  await expect(
    page.getByRole("button", { name: "Review current remote" }),
  ).toBeVisible();
  await expect(page.getByText(/Automatic receiving stopped/)).toBeVisible();

  const visualDirectory = process.env.SSHC_VISUAL_DIR;
  if (visualDirectory !== undefined) {
    await page
      .getByRole("button", { name: "Review current remote" })
      .scrollIntoViewIfNeeded();
    await page.screenshot({
      path: `${visualDirectory}/sync-receive-only-diverged-mobile.png`,
      fullPage: true,
    });
  }

  await page.getByRole("button", { name: "Review current remote" }).click();
  await expect(
    page.getByRole("heading", { name: "Receive current remote" }),
  ).toBeVisible();
  await expect(page.getByText(/workstation-2/)).toBeVisible();
  if (visualDirectory !== undefined) {
    await page
      .getByRole("heading", { name: "Receive current remote" })
      .scrollIntoViewIfNeeded();
    await page.screenshot({
      path: `${visualDirectory}/sync-receive-only-preview-mobile.png`,
      fullPage: true,
    });
  }
  await page.getByRole("button", { name: "Receive this remote" }).click();
  await expect(
    page.getByText("Applied. The change is in History and can be rolled back."),
  ).toBeVisible();
});

// S3 のバケット名は63字まで書けて、ハイフンが無ければ折り返す所が無い。スマホの幅でも、同期先は枠の中で
// 折り返し、［Edit bucket settings］も押せるまま残る。
test("wraps a long bucket name inside the bucket card on a phone", async ({ page, installation }) => {
  const bucket = "sshcsyncbucketwithaverylongnameforcheckingthelayout123456789012";
  await page.route("**/api/v1/sync**", async (route) => {
    const request = route.request();
    if (new URL(request.url()).pathname === "/api/v1/sync" && request.method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          configured: true,
          keyConfigured: true,
          locked: false,
          auto: { enabled: false, phase: "idle" },
          endpoint: "https://r2.example.test",
          bucket,
          path: "team",
          region: "auto",
          synced: false,
          direction: "both",
        }),
      });
      return;
    }
    await route.continue();
  });

  await openApplication(page, installation);
  await openSection(page, "Sync");
  await page.setViewportSize({ width: 360, height: 800 });
  await page.getByText("Manage sync settings").click();
  const card = page.getByRole("heading", { name: "Bucket", exact: true }).locator("xpath=ancestor::section[1]");
  const destination = card.getByText(bucket, { exact: false });
  await expect(destination).toBeVisible();
  const [cardBox, destinationBox] = await Promise.all([card.boundingBox(), destination.boundingBox()]);
  expect(destinationBox!.x).toBeGreaterThanOrEqual(cardBox!.x);
  expect(destinationBox!.x + destinationBox!.width).toBeLessThanOrEqual(cardBox!.x + cardBox!.width);
  const edit = card.getByRole("button", { name: "Edit bucket settings" });
  await edit.scrollIntoViewIfNeeded();
  await expect(edit).toBeInViewport();
});

// 受信のみのマシンを送受信に変える前に、次の同期で送る変更を見せる。方向だけを送り、認証情報や鍵は送らない。
test("changes the direction of a receive-only machine after listing what it will send", async ({ page, installation }) => {
  let direction = "pull";
  let changed: unknown;
  const status = () => ({
    configured: true,
    keyConfigured: true,
    locked: false,
    auto: { enabled: false, phase: "idle" },
    endpoint: "https://r2.example.test",
    bucket: "sshc",
    path: "team",
    region: "auto",
    synced: false,
    direction,
  });
  await page.route("**/api/v1/sync**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/v1/sync" && request.method() === "GET") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(status()) });
      return;
    }
    if (path === "/api/v1/sync/push" && request.method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          message: "2 changes (+1 ~1 -0): id_dunlin, config",
          added: 1,
          modified: 1,
          removed: 0,
          paths: { added: ["id_dunlin"], modified: ["config"], removed: [] },
        }),
      });
      return;
    }
    if (path === "/api/v1/sync/direction" && request.method() === "PUT") {
      changed = request.postDataJSON();
      direction = "both";
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(status()) });
      return;
    }
    await route.continue();
  });

  await openApplication(page, installation);
  await openSection(page, "Sync");
  await page.getByRole("button", { name: "Change direction" }).click();
  const dialog = page.getByRole("dialog", { name: "Change the sync direction" });
  await dialog.getByLabel("Direction").selectOption("both");
  await expect(dialog.getByText("id_dunlin")).toBeVisible();
  await expect(dialog.getByText("config", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Change direction" }).click();

  await expect(dialog).toBeHidden();
  expect(changed).toEqual({ direction: "both" });
  await expect(page.getByText("The sync direction was changed.")).toBeVisible();
  // 設定したあとは、バケットの設定を編集しても方向の欄を出さない。方向は上のダイアログだけで変える。
  await page.getByText("Manage sync settings").click();
  await page.getByRole("button", { name: "Edit bucket settings" }).click();
  await expect(page.getByLabel("Direction")).toHaveCount(0);
});
