import { test as base, expect, type BrowserContext, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { Theme } from "../../src/theme/theme";

// engineStartPollMs は、起動した sshcエンジンが URL を答えるようになったかを聞き直す間隔である。
const engineStartPollMs = 100;
// engineStopLimitMs は、SIGTERM を受けた sshcエンジンが自分で止まるのを待つ上限である。ふだんは1秒もかからない。
// 過ぎたら強制終了して、テストを失敗にする。黙って強制終了すると、止まらない不具合が待ち時間に隠れる。
const engineStopLimitMs = 10_000;

const binaryPath = resolve(
  process.cwd(),
  "..",
  "bin",
  process.platform === "win32" ? "sshc.exe" : "sshc",
);

function isolatedEnvironment(home: string): NodeJS.ProcessEnv {
  const shared = {
    PATH: process.env.PATH ?? "",
    npm_config_prefix: "/somewhere/desktop",
  };
  if (process.platform !== "win32") {
    // launchd/systemd and GUI launchers may supply no useful TERM. Keep the
    // engine fixture deliberately hostile so local-shell tests prove that
    // sshc describes its embedded terminal rather than inheriting this value.
    return { ...shared, HOME: home, TERM: "dumb" };
  }
  const systemRoot = process.env.SystemRoot ?? "C:\\Windows";
  return {
    ...shared,
    HOME: home,
    USERPROFILE: home,
    HOMEDRIVE: home.slice(0, 2),
    HOMEPATH: home.slice(2),
    LOCALAPPDATA: join(home, "AppData", "Local"),
    APPDATA: join(home, "AppData", "Roaming"),
    TEMP: join(home, "Temp"),
    TMP: join(home, "Temp"),
    SystemRoot: systemRoot,
    windir: systemRoot,
    ComSpec: process.env.ComSpec ?? join(systemRoot, "system32", "cmd.exe"),
    PATHEXT: process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD",
  };
}

// UnknownFutureDirective (in includedConfig) stands for a keyword sshc does not model and must keep as written.
// OpenSSH stops at a keyword it does not know, so the entry file names it in IgnoreUnknown, as a person keeping
// such a line would. It sits above every Include, so the line is still covered after a test moves it into a group.
const entryConfig = [
  "# Managed by hand since 2019. Do not reformat.",
  "",
  "IgnoreUnknown UnknownFutureDirective",
  "Include conf.d/*.conf",
  "",
  "Host bastion",
  "\tHostName=203.0.113.10",
  "\tUser    ops",
  "\tPort 2222",
  "",
  "Host *",
  "\tServerAliveInterval 30",
  "",
].join("\n");

const includedConfig = [
  "Host nas",
  "\tHostName 198.51.100.20",
  "\tUser aida",
  '\tUnknownFutureDirective some "quoted value" 3',
  "",
].join("\n");

const knownHosts =
  "203.0.113.10 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGZpeHR1cmVrZXlmaXh0dXJla2V5Zml4dHVyZWtl fixture\n";

export type Installation = {
  home: string;
  url: string;
  // anotherEntryURL は、もう1つの一度きりの URL を返す。自分のセッションでサインインする2つ目のブラウザに使う。
  anotherEntryURL(): Promise<string>;
  // restartEngine は、画面を開いたまま sshc エンジンを止め、同じ HOME とポートで起動し直す。
  restartEngine(): Promise<void>;
  read(relative: string): Promise<string>;
  write(relative: string, contents: string): Promise<void>;
};

async function buildHome(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), "sshc-e2e-"));
  if (!home.startsWith(tmpdir())) {
    throw new Error(
      "the end-to-end home is not inside the temporary directory",
    );
  }
  const root = join(home, ".ssh");
  await mkdir(join(root, "conf.d"), { recursive: true, mode: 0o700 });
  await writeFile(join(root, "config"), entryConfig, { mode: 0o600 });
  await writeFile(join(root, "conf.d", "10-home.conf"), includedConfig, {
    mode: 0o600,
  });
  await writeFile(join(root, "known_hosts"), knownHosts, { mode: 0o600 });
  return home;
}

async function restrictToThisUser(target: string): Promise<void> {
  if (process.platform !== "win32") return;
  const user = process.env.USERNAME ?? "";
  await new Promise<void>((done, fail) => {
    const child = spawn(
      "icacls",
      [
        target,
        "/inheritance:r",
        "/grant",
        "*S-1-5-18:(F)",
        "/grant",
        "*S-1-5-32-544:(F)",
        "/grant",
        `${user}:(F)`,
      ],
      { stdio: "ignore" },
    );
    child.on("error", fail);
    child.on("exit", (code) =>
      code === 0 ? done() : fail(new Error(`icacls ${target} exited ${String(code)}`)),
    );
  });
}

// engineOutputKept is how much of what the engine wrote last is kept for the error when it stops early.
const engineOutputKept = 2_000;

// handoffPath is where a started engine writes how the CLI reaches it (internal/handoff FileName, in the state
// directory). The engine writes it once it holds the engine lock and listens.
function handoffPath(home: string): string {
  return join(home, ".ssh", "sshc", "cli");
}

// handoffPollMs is how often the start waits for the handoff to appear.
const handoffPollMs = 50;

// askForEntryURL は、home の sshcエンジンに、ブラウザがサインインする一度きりの URL を求める。sshcエンジンが
// まだ起動の途中で URL を返さなかったときは null を返す。
function askForEntryURL(home: string): Promise<string | null> {
  return new Promise((answer) => {
    // --no-browser を付けないと、sshc は出した URL を既定のブラウザでも開く。URL は一度しか使えないので、
    // 既定のブラウザが先に開くと、テストのページは bootstrap_rejected で断られる。テストを走らせた人の
    // ブラウザにも、テストの数だけタブが開く。
    const asking = spawn(binaryPath, ["open", "--no-browser"], {
      env: isolatedEnvironment(home),
      stdio: ["ignore", "pipe", "ignore"],
    });
    let printed = "";
    asking.stdout?.on("data", (chunk: Buffer) => {
      printed += chunk.toString("utf8");
    });
    asking.on("exit", (code) => {
      const url = printed.trim();
      answer(code === 0 && url.startsWith("http://") ? url : null);
    });
    asking.on("error", () => answer(null));
  });
}

function startBinary(
  home: string,
): Promise<{ child: ChildProcess; url: string }> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(binaryPath, ["engine"], {
      env: isolatedEnvironment(home),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let exited = false;
    // What the engine wrote last says why it stopped; without it a start that fails only under load cannot be told
    // apart from any other.
    let written = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      written = (written + chunk.toString("utf8")).slice(-engineOutputKept);
    });
    // Read and drop what it prints otherwise: a pipe left unread fills, and the engine then stops at its next line.
    child.stdout?.resume();
    child.on("exit", (code) => {
      exited = true;
      rejectPromise(new Error(`sshc engine exited with ${String(code)}: ${written.trim()}`));
    });

    const deadline = Date.now() + 15_000;
    const ask = () => {
      if (exited) return;
      if (Date.now() > deadline) {
        child.kill("SIGKILL");
        rejectPromise(new Error("sshc printed no URL within 15s"));
        return;
      }
      void askForEntryURL(home).then((url) => {
        if (url === null) setTimeout(ask, engineStartPollMs);
        else resolvePromise({ child, url });
      });
    };
    // sshc open starts an engine of its own when it finds none, and takes the engine lock for a moment to look. Run
    // before the engine started here held the lock, it made that engine find the lock taken and exit ("holds the lock
    // but left no readable handoff"), which failed a test now and then on a busy machine. So it asks once the engine
    // wrote its handoff.
    const waitForHandoff = () => {
      if (exited) return;
      if (Date.now() > deadline) {
        child.kill("SIGKILL");
        rejectPromise(new Error("sshc wrote no handoff within 15s"));
        return;
      }
      access(handoffPath(home)).then(ask, () => setTimeout(waitForHandoff, handoffPollMs));
    };
    waitForHandoff();
  });
}

// closeScreens は、テストが開いた画面を閉じる。画面を開いたままエンジンを止めると、画面が裏で続ける問い合わせに答える
// page.route の処理がエンジンに届かずに失敗し、確認の済んだテストまで失敗になる。途中の処理の失敗は、閉じたことが理由
// なので無視する。ページではなくコンテキストを閉じるのは、Playwright が失敗したテストの画面をその直前に記録するため。
async function closeScreens(context: BrowserContext): Promise<void> {
  await Promise.all(context.pages().map((page) => page.unrouteAll({ behavior: "ignoreErrors" })));
  await context.unrouteAll({ behavior: "ignoreErrors" });
  await context.close();
}

async function stopEngine(child: ChildProcess): Promise<void> {
  const exited = new Promise((done) => child.on("exit", done));
  let overdue = false;
  child.kill("SIGTERM");
  const limit = setTimeout(() => {
    overdue = true;
    child.kill("SIGKILL");
  }, engineStopLimitMs);
  await exited;
  clearTimeout(limit);
  if (overdue) throw new Error(`sshc engine did not stop within ${engineStopLimitMs}ms of SIGTERM`);
}

export const windowsShell = process.platform === "win32";

export const shellSays = {
  size: windowsShell
    ? '"$($Host.UI.RawUI.WindowSize.Height)-$($Host.UI.RawUI.WindowSize.Width)"'
    : 'stty size | tr " " "-"',
  redWord: (word: string) =>
    windowsShell
      ? `"$([char]27)[31m${word}$([char]27)[0m"`
      : `printf '\\033[31m${word}\\033[0m\\n'`,
  lateEcho: (text: string) =>
    windowsShell
      ? `Start-Job { Start-Sleep 2; "${text}" } | Out-Null; Start-Sleep 3; Receive-Job * | Out-String`
      : `(sleep 2; echo ${text}) &`,
};

export const test = base.extend<{ installation: Installation }>({
  page: async ({ page }, use) => {
    // Page navigation, including About's opening check, must not ask GitHub.
    // テストが開くほかのタブも問い合わせないよう、context 全体に掛ける。テストごとの答えは page に登録し、こちらより優先される。
    const current = process.env.SSHC_VISUAL_VERSION ?? "dev";
    await page.context().route(/\/api\/v1\/update(?:\/check)?$/, (route) => route.fulfill({
      json: { current, available: false, canUpdate: false },
    }));
    if (process.env.SSHC_VISUAL_DIR !== undefined) await prepareForScreenshots(page);
    await use(page);
  },
  installation: async ({ context }, use) => {
    const home = await buildHome();
    const started = await startBinary(home);
    const { url } = started;
    let { child } = started;
    const installation: Installation = {
      home,
      url,
      async anotherEntryURL() {
        const another = await askForEntryURL(home);
        if (another === null) throw new Error("the running engine gave no URL for another browser");
        return another;
      },
      async restartEngine() {
        await stopEngine(child);
        ({ child } = await startBinary(home));
      },
      async read(relative) {
        return readFile(join(home, ".ssh", relative), "utf8");
      },
      async write(relative, contents) {
        const target = join(home, ".ssh", relative);
        await mkdir(dirname(target), { recursive: true, mode: 0o700 });
        await writeFile(target, contents, { mode: 0o600 });
        if (relative.startsWith("sshc/")) {
          await restrictToThisUser(dirname(target));
          await restrictToThisUser(target);
        }
      },
    };
    await use(installation);
    await closeScreens(context);
    await stopEngine(child);
    await rm(home, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  },
});

// prepareForScreenshots は、ドキュメントなどに載せる画像を撮るときだけ使う。
// - 撮ったマシンの名前・メモリ・起動からの時間が画像に写らないよう、Home などのマシンの状態を決まった値で答える。
// - メニューや知らせが出る途中・消える途中で写らないよう、動きを減らす（アプリは OS の「動きを減らす」に従う）。
async function prepareForScreenshots(page: Page): Promise<void> {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/api/v1/terminal/machine", (route) => route.fulfill({
    json: { hostname: "workstation", os: "linux", uptimeSeconds: 3 * 86_400, cpuPercent: 12, memoryTotalBytes: 32 * 2 ** 30, memoryUsedBytes: 9 * 2 ** 30 },
  }));
}

export const masterPassword = "an end to end master password";

export async function openApplication(
  page: Page,
  installation: { url: string },
) {
  const response = await page.goto(installation.url);
  const confirmation = page.getByLabel("Confirm master password", {
    exact: true,
  });
  await expect(
    page.getByLabel("Master password", { exact: true }),
  ).toBeVisible();
  await page
    .getByLabel("Master password", { exact: true })
    .fill(masterPassword);
  if (await confirmation.isVisible()) {
    await confirmation.fill(masterPassword);
    await page.getByRole("button", { name: "Create the vault" }).click();
  } else {
    await page.getByRole("button", { name: "Open" }).click();
  }
  await expect(sessionStatus(page)).toContainText("Local session active");
  return response;
}

export function sessionStatus(page: Page) {
  return page.locator("[data-session-status]");
}

// leaveSettings は、PC で設定を開いているとき、サイドバーの［戻る］を押す。設定を開いているあいだ、サイドバーには
// 設定の一覧が出ていて、セッションの一覧とほかの画面へのリンクが無い。サイドバーを閉じている PC とスマホでは、
// もとの一覧のままなので何もしない。
export async function leaveSettings(page: Page): Promise<void> {
  if (!new URL(page.url()).pathname.startsWith("/settings")) return;
  const application = page.locator(".sshc-app");
  if (await application.getAttribute("data-mobile") === "true" || await application.getAttribute("data-navigation-hidden") === "true") return;
  await page.getByRole("navigation", { name: "Primary" }).getByRole("button", { name: /^Back/ }).click();
  await expect(page).not.toHaveURL(/\/settings(\/|$)/);
}

// openLocalShell starts a local shell through the "New session" picker
// in the primary navigation, the same dialog SFTP uses to choose a host.
export async function openLocalShell(page: Page): Promise<void> {
  await leaveSettings(page);
  const navigation = page.getByRole("navigation", { name: "Primary" });
  await navigation.getByRole("button", { name: "New session", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "New session" });
  await dialog.getByRole("button", { name: /^Local shell, localhost/ }).click();
  await expect(dialog).toBeHidden();
}

export async function openSection(page: Page, name: string): Promise<void> {
  await expect(sessionStatus(page)).toContainText("Local session active");
  if (name === "Terminal") {
    // Terminal no longer has a product-menu entry. Most tests reach it by
    // selecting or creating a session; the few empty-state tests
    // still need to exercise the routable screen directly.
    await page.evaluate(() => {
      window.history.pushState(null, "", "/terminal");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    return;
  }
  await leaveSettings(page);
  const navigation = page.getByRole("navigation", { name: "Primary" });
  if (["Home", "Connections", "SFTP"].includes(name)) {
    await navigation.getByRole("link", { name, exact: true }).click();
    return;
  }
  await navigation.getByRole("link", { name: "Menu", exact: true }).click();
  if (name === "Menu") return;
  await page.getByRole("link", { name: `Open ${name}`, exact: true }).click();
}

export async function openSettingsPage(
  page: Page,
  name: "General" | "Appearance" | "Terminal" | "Sessions" | "SFTP" | "Notifications" | "Vault" | "Machines" | "Open connections",
): Promise<void> {
  await expect(sessionStatus(page)).toContainText("Local session active");
  await leaveSettings(page);
  const navigation = page.getByRole("navigation", { name: "Primary" });
  await navigation.getByRole("link", { name: "Menu", exact: true }).click();
  await page.getByRole("link", { name: `Open ${name}`, exact: true }).click();
}

// themeChoiceLabels are the names of the choices on Settings → Appearance. It is keyed by Theme, so a new
// theme has to be named here, and appearance.spec.ts then checks it like the others.
export const themeChoiceLabels: Record<Theme, string> = { system: "System", light: "Light", "white-blue": "White blue", "white-purple": "White purple", dark: "Dark", "dark-blue": "Dark blue", "dark-purple": "Dark purple" };

// chooseTheme picks the theme on Settings → Appearance, the one place the signed-in app offers it.
export async function chooseTheme(page: Page, theme: Theme): Promise<void> {
  await openSection(page, "Appearance");
  // The radio itself is visually hidden behind its picture, so the choice is made by pressing its label.
  const themes = page.getByRole("radiogroup", { name: "Theme" });
  // The name is matched whole: "Dark" is also part of "Dark blue".
  const name = themeChoiceLabels[theme];
  const choice = themes.getByRole("radio", { name, exact: true });
  const alreadyChosen = await choice.isChecked();
  await themes.locator("label").filter({ hasText: new RegExp(`^${name}$`) }).click();
  await expect(choice).toBeChecked();
  // The choice applies once it is saved. A theme that was chosen already leaves nothing to save.
  const bar = page.locator("[data-save-bar]");
  if (!alreadyChosen || await bar.count() > 0) await bar.getByRole("button").last().click();
  await expect(bar).toHaveCount(0);
}

export async function changeDisplayLanguage(
  page: Page,
  locale: "en" | "ja",
): Promise<void> {
  const returnURL = page.url();
  await page.evaluate(() => {
    window.history.pushState(null, "", "/menu");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await page
    .getByRole("region", { name: "Menu" })
    .getByLabel("Language", { exact: true })
    .selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await page.goBack();
  await expect(page).toHaveURL(returnURL);
}

// clickAndAwait は、buttonName のボタンを押し、URL に path を含む method の要求の応答を待って、その状態コードを返す。
export async function clickAndAwait(
  page: Page,
  buttonName: string,
  { path, method = "POST" }: { path: string; method?: string },
): Promise<number> {
  const [response] = await Promise.all([
    page.waitForResponse(
      (candidate) =>
        candidate.url().includes(path) &&
        candidate.request().method() === method,
    ),
    page.getByRole("button", { name: buttonName, exact: true }).click(),
  ]);
  return response.status();
}

export { expect };
