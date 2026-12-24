import { chooseTheme, clickAndAwait, expect, openSection, sessionStatus, test, openApplication } from "./support/environment";

test("exchanges the fragment for a session and removes it from the address bar", async ({
  page,
  context,
  installation,
}) => {
  await openApplication(page, installation);

  await expect(page.getByRole("heading", { name: "sshc", level: 1 })).toBeVisible();
  await expect(sessionStatus(page)).toContainText("Local session active");

  expect(await page.evaluate(() => window.location.hash)).toBe("");
  expect(await page.evaluate(() => document.cookie)).toBe("");

  const cookies = await context.cookies();
  const session = cookies.find((cookie) => cookie.name === "sshc_session");
  expect(session).toBeDefined();
  expect(session?.httpOnly).toBe(true);
  expect(session?.sameSite).toBe("Strict");
  expect(session?.secure).toBe(false);
});

test("refuses a replayed bootstrap fragment in a fresh browser context", async ({
  browser,
  installation,
}) => {
  const first = await browser.newContext();
  const firstPage = await first.newPage();
  await firstPage.goto(installation.url);
  await expect(firstPage.getByLabel("Master password", { exact: true })).toBeVisible();
  await first.close();

  const second = await browser.newContext();
  const secondPage = await second.newPage();
  await secondPage.goto(installation.url);
  await expect(secondPage.getByRole("alert")).toContainText("This URL was already used or is no longer valid.");

  // 同じタブに新しいURLを貼っても、変わるのは # から後ろだけである。
  await secondPage.goto(await installation.anotherEntryURL());
  await expect(secondPage.getByLabel("Master password", { exact: true })).toBeVisible();
  await second.close();
});

test("contacts no origin but its own", async ({ page, installation }) => {
  const requested: string[] = [];
  page.on("request", (request) => requested.push(request.url()));

  await openApplication(page, installation);
  await openSection(page, "Config");
  await expect(page.getByRole("heading", { name: "Include hierarchy" })).toBeVisible();

  const origin = new URL(installation.url).origin;
  const foreign = requested.filter((url) => !url.startsWith(origin) && !url.startsWith("data:"));
  expect(foreign, `these requests left the origin: ${foreign.join(", ")}`).toEqual([]);
});

test("enforces the content security policy in the browser, not only in the header", async ({
  page,
  installation,
}) => {
  const response = await openApplication(page, installation);
  expect(response?.headers()["content-security-policy"]).toBe(
    "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; " +
      "form-action 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; " +
      "img-src 'self' data:; connect-src 'self'; trusted-types sshc-service-worker defaultWorkerFactory " +
      "diffEditorWidget diffReview domLineBreaksComputer dompurify editorGhostText editorViewLayer " +
      "richScreenReaderContent standaloneColorizer stickyScrollViewLayer tokenizeToString; " +
      "require-trusted-types-for 'script'",
  );

  // The policy names only the Trusted Types policies sshc and its editor
  // create, and without 'allow-duplicates' a name, once created, cannot be
  // created again. The editor is not loaded on this page yet.
  const policyCreation = await page.evaluate(() => {
    const factory = (window as unknown as { trustedTypes: { createPolicy(name: string, rules: object): unknown } }).trustedTypes;
    const create = (name: string) => {
      try {
        factory.createPolicy(name, {});
        return "created";
      } catch {
        return "refused";
      }
    };
    return { unlisted: create("sshc-unlisted"), listed: create("editorViewLayer"), again: create("editorViewLayer") };
  });
  expect(policyCreation).toEqual({ unlisted: "refused", listed: "created", again: "refused" });

  const inlineRan = await page.evaluate(async () => {
    const marker = "__sshc_inline_marker";
    try {
      const element = document.createElement("script");
      element.textContent = `window.${marker} = true;`;
      document.head.appendChild(element);
    } catch {
      return false;
    }
    await new Promise<void>((done) => requestAnimationFrame(() => done()));
    return Boolean((window as unknown as Record<string, unknown>)[marker]);
  });
  expect(inlineRan, "an inline script executed despite the policy").toBe(false);

  const crossOrigin = await page.evaluate(async () => {
    try {
      await fetch("https://example.invalid/collect", { mode: "no-cors" });
      return "allowed";
    } catch {
      return "blocked";
    }
  });
  expect(crossOrigin).toBe("blocked");
});

test("keeps the browser registration separate from the origin-scoped CSRF token", async ({ page, installation }) => {
  await openApplication(page, installation);
  await expect(sessionStatus(page)).toContainText("Local session active");

  expect(await page.evaluate(() => Object.keys(window.localStorage))).toEqual(["sshc.browser.registration.v1"]);
  expect(await page.evaluate(() => window.localStorage.getItem("sshc.browser.registration.v1"))).toMatch(
    /^[A-Za-z0-9_-]{43}$/,
  );
  // どのsshcエンジンを選んでいるかは、このマシンの設定を読んでから、タブごとに置く。
  await expect.poll(() => page.evaluate(() => Object.keys(window.sessionStorage).sort())).toEqual(
    ["sshc.remote-session.run-target.v1", "sshc.session.csrf"],
  );
  expect(await page.evaluate(() => window.sessionStorage.getItem("sshc.remote-session.run-target.v1"))).toBe("");
  expect(await page.evaluate(() => window.sessionStorage.getItem("sshc.session.csrf"))).toMatch(
    /^[A-Za-z0-9_-]{43}$/,
  );

  await openSection(page, "Menu");
  await page.getByRole("region", { name: "Menu" }).getByLabel("Language", { exact: true }).selectOption("ja");

  const stored = await page.evaluate(() => ({
    keys: Object.keys(window.localStorage).sort(),
    language: window.localStorage.getItem("sshc.language"),
    session: Object.keys(window.sessionStorage).sort(),
  }));
  expect(stored.keys).toEqual(["sshc.browser.registration.v1", "sshc.language"]);
  expect(["en", "ja"]).toContain(stored.language);
  expect(stored.session).toEqual(["sshc.remote-session.run-target.v1", "sshc.session.csrf"]);
});

test("keeps the chosen appearance, and writes nothing else", async ({ page, installation }) => {
  await openApplication(page, installation);
  await expect(sessionStatus(page)).toContainText("Local session active");

  expect(await page.evaluate(() => Object.keys(window.localStorage))).toEqual(["sshc.browser.registration.v1"]);

  await chooseTheme(page, "dark");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  await chooseTheme(page, "system");
  await openSection(page, "Menu");
  await page.getByRole("region", { name: "Menu" }).getByLabel("Language", { exact: true }).selectOption("ja");

  const stored = await page.evaluate(() => ({
    keys: Object.keys(window.localStorage).sort(),
    theme: window.localStorage.getItem("sshc.theme"),
  }));
  expect(stored.keys).toEqual(["sshc.browser.registration.v1", "sshc.language", "sshc.theme"]);
  expect(stored.theme).toBe("system");
});

test("keeps the chosen language across a reload, and translates the panels", async ({
  page,
  installation,
}) => {
  await openApplication(page, installation);
  await expect(sessionStatus(page)).toContainText("Local session active");

  await openSection(page, "Menu");
  await page.getByRole("region", { name: "Menu" }).getByLabel("Language", { exact: true }).selectOption("ja");
  await page.getByRole("navigation", { name: "メインナビゲーション" }).getByRole("link", { name: "Menu", exact: true }).click();
  await expect(page.getByRole("link", { name: "SSH Keysを開く", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "SSH Keysを開く", exact: true }).click();
  await expect(page.getByRole("heading", { name: "SSH Keys", level: 2 })).toBeVisible();
  await expect(page.getByRole("button", { name: "鍵を作成", exact: true })).toBeVisible();

  await page.reload();
  await expect(page).toHaveURL(/\/keys$/);
  await expect(page.getByRole("heading", { name: "SSH Keys", level: 2 })).toBeVisible();
  await expect(page.getByRole("button", { name: "鍵を作成", exact: true })).toBeVisible();
  expect(await page.evaluate(() => Object.keys(window.localStorage).sort())).toEqual([
    "sshc.browser.registration.v1",
    "sshc.language",
  ]);
});

test("survives a reload", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Connections");
  await expect(page.getByRole("navigation", { name: "Connections" })).toBeVisible();

  await page.reload();

  await expect(page).toHaveURL(/\/connections\/servers$/);
  await expect(
    page.getByRole("navigation", { name: "Connections" }).getByRole("button", { name: "bastion", exact: true }),
  ).toBeVisible();

  await page.getByRole("navigation", { name: "Connections" }).getByRole("button", { name: "bastion", exact: true }).click();
  await page.getByLabel("Port", { exact: true }).fill("2255");
  expect(await clickAndAwait(page, "Save", { path: "/api/v1/connections", method: "PATCH" })).toBe(200);
  expect(await installation.read("config")).toContain("Port 2255");
});

test("signs out of this browser and does not re-enter on its own", async ({ page, context, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Menu");
  const menu = page.getByRole("region", { name: "Menu" });
  await menu.getByRole("button", { name: "Sign out of this browser" }).click();
  await page.getByRole("dialog", { name: "Sign out of this browser?" })
    .getByRole("button", { name: "Sign out of this browser" }).click();

  await expect(page.getByRole("heading", { name: "Session ended" })).toBeVisible();
  expect(await page.evaluate(() => window.localStorage.getItem("sshc.browser.registration.v1"))).toBeNull();
  expect((await context.cookies()).find((cookie) => cookie.name === "sshc_session")).toBeUndefined();

  // Reloading has nothing to recover from: the registration is gone as well.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Session ended" })).toBeVisible();
});

test("signs the other browsers out from the menu and keeps this one", async ({ page, installation, browser }) => {
  await openApplication(page, installation);
  const second = await browser.newContext();
  try {
    const other = await second.newPage();
    await other.goto(await installation.anotherEntryURL());
    await expect(sessionStatus(other)).toContainText("Local session active");

    await openSection(page, "Menu");
    const menu = page.getByRole("region", { name: "Menu" });
    await menu.getByRole("button", { name: "Sign out other browsers" }).click();
    await page.getByRole("dialog", { name: "Sign out the other browsers?" })
      .getByRole("button", { name: "Sign them out" }).click();
    await expect(page.getByText("The other browsers were signed out.")).toBeVisible();

    await expect(other.getByRole("heading", { name: "Session ended" })).toBeVisible({ timeout: 20_000 });
    await other.reload();
    await expect(other.getByRole("navigation", { name: "Primary" })).toHaveCount(0);
  } finally {
    await second.close();
  }

  await page.reload();
  await expect(sessionStatus(page)).toContainText("Local session active");
});
