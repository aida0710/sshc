import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { changeDisplayLanguage, expect, openApplication, test } from "./support/environment";

const visualDirectory = process.env.SSHC_VISUAL_DIR;

// offeredSessions は、sshc エンジンが止まる前に開いていたセッションである。dunlin では Claude Code が会話を続けていた。
const offeredSessions = [
  { kind: "ssh", alias: "dunlin", workspaceId: "default", workingDirectory: "~/src/dunlin-api", program: "Claude Code" },
  { kind: "ssh", alias: "pelican", workspaceId: "default", workingDirectory: "~/logs" },
  { kind: "shell", workspaceId: "default", pinnedTitle: "build", workingDirectory: "/home/me/src/mirage", program: "Claude Code" },
];

// stubRestartedEngine は、このマシンの sshc エンジンを、起動し直して開き直しを申し出るものに見せる。restart を呼ぶまでは
// 申し出が無く、呼ぶとセッションの一覧が新しい申し出を名乗るので、画面が尋ねる。セッションは開いていない。開き直す
// 要求の本文を集める。
async function stubRestartedEngine(page: Page) {
  let restarted = false;
  const restoreRequests: unknown[] = [];
  await page.route("**/api/v1/terminal/sessions", async (route) => {
    if (route.request().method() !== "GET") {
      await route.fallback();
      return;
    }
    await route.fulfill({ json: restarted ? { sessions: [], maxSessions: 50, restoreOffer: "after-restart" } : { sessions: [], maxSessions: 50 } });
  });
  await page.route("**/api/v1/terminal/restore", async (route) => {
    const request = route.request();
    if (request.method() === "POST") {
      restoreRequests.push(request.postDataJSON());
      await route.fulfill({ json: { opened: offeredSessions.length, failed: 0 } });
    } else if (request.method() === "GET") {
      await route.fulfill({ json: { sessions: restarted ? offeredSessions : [] } });
    } else {
      await route.fulfill({ status: 204 });
    }
  });
  return { restart: () => { restarted = true; }, restoreRequests };
}

async function capture(page: Page, name: string) {
  if (visualDirectory === undefined) return;
  await mkdir(visualDirectory, { recursive: true });
  await page.screenshot({ path: join(visualDirectory, name) });
}

test("reopening offers to resume Claude Code in the sessions that ran it", async ({ page, installation }) => {
  const engine = await stubRestartedEngine(page);
  await openApplication(page, installation);
  await changeDisplayLanguage(page, "ja");
  engine.restart();

  const question = page.getByRole("dialog", { name: "前回のセッションを復元しますか" });
  await expect(question).toBeVisible();
  const choice = question.getByRole("checkbox", { name: "Claude Codeも前の会話から再開する" });
  await expect(choice).toBeChecked();
  await expect(question.getByText("Claude Code", { exact: true })).toHaveCount(2);
  await capture(page, "restore-claude-code-on-desktop.png");

  await choice.uncheck();
  await capture(page, "restore-claude-code-off-desktop.png");
  await choice.check();
  await page.setViewportSize({ width: 390, height: 844 });
  await capture(page, "restore-claude-code-on-mobile.png");

  await question.getByRole("button", { name: "復元", exact: true }).click();
  await expect(question).toHaveCount(0);
  expect(engine.restoreRequests).toEqual([{ startPrograms: true }]);
});
