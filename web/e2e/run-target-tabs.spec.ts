import type { Page } from "@playwright/test";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { expect, openApplication, openSection, test, type Installation } from "./support/environment";
import { connectSFTPHost } from "./support/sftp";
import { programStatusCommand, terminalKeyboard } from "./support/terminal";
import { chooseEngine, connectMirage, engineSwitcher, expectShownEngine, mirageSession, openShellOnR100, serveTwoRemoteMachines } from "./support/twoRemoteMachines";

// リモートセッションの選択はタブごとに持つ。タブ1が r100、タブ2が mirage を選んだとき、どちらのタブからも、自分が
// 出しているマシンにだけ要求が届くことを確かめる。

// openAnotherTab は、サインイン済みの同じブラウザで2つ目のタブを開く。
async function openAnotherTab(page: Page) {
  const another = await page.context().newPage();
  const mirage = await serveTwoRemoteMachines(another);
  await another.goto(new URL("/", page.url()).href);
  await expect(engineSwitcher(another)).toBeVisible();
  return { another, mirage };
}

// hearOfTheChoice は、ほかのタブが name を選んだことを書いた設定を、page が読み終えるまで待つ。読む前に確かめると、
// 選択がタブのあいだで共有されていても通ってしまう。
async function hearOfTheChoice(page: Page, name: string) {
  await page.waitForResponse(async (response) => {
    if (new URL(response.url()).pathname !== "/api/v1/settings" || response.request().method() !== "GET") return false;
    const settings = await response.json() as { state: { interface?: { runTarget?: string } } };
    return settings.state.interface?.runTarget === name;
  }, { timeout: 15_000 });
}

// openTwoTabs は、タブ1で r100 のシェルを開き、タブ2を開いたところまで進める。
async function openTwoTabs(page: Page, installation: Installation) {
  const firstMirage = await serveTwoRemoteMachines(page);
  await openApplication(page, installation);
  await openShellOnR100(page);
  const { another, mirage: secondMirage } = await openAnotherTab(page);
  return { another, firstMirage, secondMirage };
}

test("ほかのタブがリモートセッションを選び直しても、打っている文字も操作も、このタブのマシンにだけ届く", async ({ page, installation }) => {
  const { another, firstMirage, secondMirage } = await openTwoTabs(page, installation);
  await terminalKeyboard(page).focus();
  await page.keyboard.type("echo first-half");

  const heard = hearOfTheChoice(page, "mirage");
  await chooseEngine(another, "mirage");
  await expect(another.getByRole("region", { name: /^Terminal for / })).toContainText("mirage$");
  await heard;
  await page.keyboard.type("-second-half > typed.txt");
  await page.keyboard.press("Enter");

  await expect.poll(() => stat(join(installation.home, "typed.txt")).then((file) => file.size, () => 0)).toBe("first-half-second-half\n".length);
  await expectShownEngine(page, "r100");
  expect(firstMirage.typed()).toBe("");
  expect(firstMirage.requests).toEqual([]);

  await terminalKeyboard(another).focus();
  await another.keyboard.type("for mirage");
  await expect.poll(secondMirage.typed).toBe("for mirage");
  expect(secondMirage.requests).toContain(`POST terminal/sessions/${mirageSession.id}/stream`);
});

test("再読み込みしても、それぞれのタブが選んだマシンを出し、新しいタブは最後に選んだものから始まる", async ({ page, installation }) => {
  const { another } = await openTwoTabs(page, installation);
  const third = await openAnotherTab(page);
  await chooseEngine(third.another, "localhost");
  const saved = another.waitForResponse((response) => response.url().endsWith("/api/v1/settings/state") && response.ok());
  await chooseEngine(another, "mirage");
  await saved;

  await page.reload();
  await another.reload();
  await third.another.reload();

  await expectShownEngine(page, "r100");
  await expectShownEngine(another, "mirage");
  await expectShownEngine(third.another, "localhost");
  const fourth = await openAnotherTab(page);
  await expectShownEngine(fourth.another, "mirage");
});

test("転送の途中でほかのタブが選び直しても、転送は始めたタブのマシンに最後まで届く", async ({ page, installation }) => {
  const { another, firstMirage, secondMirage } = await openTwoTabs(page, installation);
  const upload = await receiveUploadsOnR100(page);
  await openSection(page, "SFTP");
  await connectSFTPHost(page, "bastion");
  await page.getByRole("tabpanel").locator('input[type="file"]:not([webkitdirectory])').setInputFiles({ name: "moved.bin", mimeType: "application/octet-stream", buffer: Buffer.alloc(uploadedFileBytes, "a") });
  await upload.firstPartArrived;

  const heard = hearOfTheChoice(page, "mirage");
  await chooseEngine(another, "mirage");
  await heard;
  upload.answerFirstPart();

  await expect.poll(upload.completedBytes, { timeout: 15_000 }).toBe(uploadedFileBytes);
  await expectShownEngine(page, "r100");
  expect(firstMirage.requests).toEqual([]);
  expect(secondMirage.requests.filter((request) => request.includes("uploads"))).toEqual([]);
});

test("離れているあいだの通知は、そのマシンを出しているタブだけが出し、押すとそのセッションを開く", async ({ page, installation }) => {
  test.skip(process.platform === "win32", "printf のエスケープシーケンスは POSIX のシェルの書き方");
  await recordNotifications(page);
  const { another } = await openTwoTabs(page, installation);
  await recordNotifications(another);
  await another.reload();
  const heard = hearOfTheChoice(page, "mirage");
  await chooseEngine(another, "mirage");
  await heard;
  for (const tab of [page, another]) await tab.evaluate(() => { document.hasFocus = () => false; });

  await terminalKeyboard(page).focus();
  await page.keyboard.type(programStatusCommand(`state=blocked:kind=permission:msg=${Buffer.from("Run make?").toString("base64")}`));
  await page.keyboard.press("Enter");

  await expect.poll(() => shownNotifications(page), { timeout: 15_000 }).toEqual([expect.stringContaining("Run make?")]);
  expect(await shownNotifications(another)).toEqual([]);
  await openSection(page, "Home");
  await page.evaluate(() => (window as unknown as NotificationRecorder).clickNotification());
  await expect(page.getByRole("region", { name: /^Terminal for / })).toBeVisible();
  await expectShownEngine(page, "r100");
});

test("選んでいないマシンの許可待ちは、いくつのタブで開いていても1回だけ通知し、押すとそのマシンのセッションを開く", async ({ page, installation }) => {
  await recordNotifications(page);
  const { another } = await openTwoTabs(page, installation);
  await recordNotifications(another);
  // 状態ごとの並びを出しているあいだは、選んでいないマシンを短い間隔で読む。
  const saved = page.waitForResponse((response) => response.url().endsWith("/api/v1/settings/state") && response.ok());
  await page.getByRole("button", { name: "Group by status" }).click();
  await saved;
  const tabs = [page, another];
  const startWaiting = [];
  for (const tab of tabs) {
    startWaiting.push(await connectMirage(tab));
    const readMirage = tab.waitForResponse((response) => response.url().endsWith("/engines/mirage/terminal/sessions"));
    await tab.reload();
    await readMirage;
    await expectShownEngine(tab, "r100");
    await tab.evaluate(() => { document.hasFocus = () => false; });
  }

  for (const start of startWaiting) start("Run make?");

  const shown = async () => (await Promise.all(tabs.map(shownNotifications))).flat();
  await expect.poll(shown, { timeout: otherMachinesReadWithinMs }).toEqual([expect.stringContaining("Run make?")]);
  // どちらのタブも、待ち始めたあとの mirage を読み終えている。
  await Promise.all(tabs.map((tab) => tab.waitForResponse((response) => response.url().endsWith("/engines/mirage/terminal/sessions"), { timeout: otherMachinesReadWithinMs })));
  expect(await shown()).toHaveLength(1);

  const notified = (await shownNotifications(page)).length === 1 ? page : another;
  await notified.evaluate(() => (window as unknown as NotificationRecorder).clickNotification());
  await expectShownEngine(notified, "mirage");
  await expect(notified.getByRole("region", { name: /^Terminal for / })).toContainText("mirage$");
});

// otherMachinesReadWithinMs は、選んでいないマシンを次に読むまでの時間（useOtherRunTargetSessions の 5 秒）に余裕を足したもの。
const otherMachinesReadWithinMs = 10_000;
// uploadedFileBytes は、アップロードするファイルの大きさ。画面は 1 MiB ずつ送るので、選び直したあとにも送る片が残る。
const uploadedFileBytes = 3 << 20;
// smallestChunkBytes は、エンジンが答える片の大きさの下限（api/openapi.yaml の SFTPUploadState）。
const smallestChunkBytes = 8 << 20;

// receiveUploadsOnR100 は、r100 から見える接続先 bastion を作りものにし、そこへのアップロードを受け取る。最初の片への
// 答えは、answerFirstPart を呼ぶまで返さない。r100 への要求はこのマシンへ付け替わっているので、頭に engines が無い。
async function receiveUploadsOnR100(page: Page) {
  let arrived = () => {};
  const firstPartArrived = new Promise<void>((resolve) => { arrived = resolve; });
  let answerFirstPart = () => {};
  const firstPartAnswered = new Promise<void>((resolve) => { answerFirstPart = resolve; });
  let offset = 0;
  let completed = 0;
  await page.route("**/api/v1/sftp/bastion/entries**", (route) => route.fulfill({ json: { path: "/srv", entries: [] } }));
  // エンジンは、アップロードを始めたときに元のファイルの版を転送に書く。始めたことを知らないこのマシンのエンジンの
  // 答えに、ここで書き足す。
  await page.route("**/api/v1/sftp/transfers", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch({ headers: { ...route.request().headers(), "sec-fetch-site": "same-origin" } });
    const queue = await response.json() as { jobs: object[] };
    return route.fulfill({ response, json: { ...queue, jobs: queue.jobs.map((job) => ({ ...job, expectedRevision: "absent" })) } });
  });
  await page.route("**/api/v1/sftp/bastion/uploads/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.endsWith("/complete")) {
      completed = offset;
      return route.fulfill({ status: 201, json: { path: "/srv/moved.bin", bytes: offset, revision: "done" } });
    }
    if (request.method() === "PATCH") {
      arrived();
      await firstPartAnswered;
      offset += request.postDataBuffer()?.byteLength ?? 0;
    }
    return route.fulfill({ json: {
      id: url.pathname.split("/").at(-1), path: "/srv/moved.bin", offset, size: uploadedFileBytes, expectedRevision: "absent",
      completedRanges: offset === 0 ? [] : [{ offset: 0, size: offset }], parallelism: 1, chunkBytes: smallestChunkBytes,
    } });
  });
  return { firstPartArrived, answerFirstPart, completedBytes: () => completed };
}

type NotificationRecorder = { shownNotifications: string[]; clickNotification: () => void };

// recordNotifications は、画面の出ないブラウザが断る Notification の代わりを置き、出した通知を控える。
async function recordNotifications(page: Page) {
  await page.addInitScript(() => {
    const recorder = window as unknown as NotificationRecorder;
    recorder.shownNotifications = [];
    class RecordedNotification {
      static permission = "granted";
      static requestPermission = async () => "granted";
      onclick: (() => void) | null = null;
      constructor(_title: string, options: { body: string }) {
        recorder.shownNotifications.push(options.body);
        recorder.clickNotification = () => this.onclick?.();
      }
      close() {}
    }
    Object.assign(window, { Notification: RecordedNotification });
  });
}

function shownNotifications(page: Page) {
  return page.evaluate(() => (window as unknown as NotificationRecorder).shownNotifications);
}
