import type { Page } from "@playwright/test";
import { expect, openApplication, openSection, test } from "./support/environment";
import { separatorsWithoutBothSides } from "./support/separators";
import { metadataSchemaVersion } from "./support/settings";
import { terminalRoot } from "./support/terminal";

// sessionListRereadsMs は、接続している間の一覧の読み直し（src/terminal/sessions.ts の connectingPollIntervalMs、
// 500ms ごと）が3回届くまでの時間である。
const sessionListRereadsMs = 1_500;

test("starts with a searchable host launcher and contacts nothing unasked", async ({
  page,
  installation,
}) => {
  await installation.write(
    "sshc/metadata.json",
    JSON.stringify({
      schemaVersion: metadataSchemaVersion,
      hosts: [
        {
          identity: { path: "config", alias: "bastion" },
          tags: ["production"],
        },
      ],
    }),
  );
  await installation.write(
    "sshc/recent-connections.json",
    JSON.stringify({
      schemaVersion: 1,
      entries: [{ alias: "bastion", lastConnectedAt: "2026-08-24T15:30:00Z" }],
    }),
  );

  const terminalRequests: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (!path.startsWith("/api/v1/terminal/")) return;
    if (request.method() === "GET") return;
    terminalRequests.push(`${request.method()} ${path}`);
  });

  await openApplication(page, installation);

  await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
  const launcher = page.getByRole("list", { name: "Available connections" });
  const bastion = launcher.getByRole("listitem").filter({ hasText: "bastion" });
  await expect(bastion).toBeVisible();
  await expect(bastion.getByText("ops@203.0.113.10:2222", { exact: true })).toBeVisible();
  // The last connection is a badge (2 months ago); its name holds the whole time.
  await expect(bastion.getByLabel(/^Last connected /u)).toBeVisible();
  await expect(page.getByText("nas", { exact: true })).toBeVisible();
  expect(terminalRequests).toEqual([]);

  await page.getByRole("searchbox", { name: "Search connections" }).fill("production");
  await expect(page.getByRole("list", { name: "Available connections" }).getByText(/bastion/)).toBeVisible();
  await expect(page.getByText("nas", { exact: true })).toHaveCount(0);
  expect(terminalRequests).toEqual([]);

  await page.getByRole("button", { name: "Manage connections" }).click();
  await expect(page.getByRole("navigation", { name: "Connections" })).toBeVisible();
});

test("the arrow keys in the search of Home bring a further connection into view, and Enter connects to the one found", async ({ page, installation }) => {
  await page.setViewportSize({ width: 1024, height: 700 });
  await installation.write("config", Array.from({ length: 60 }, (_, index) => `Host pelican-${index + 1}\n  HostName 192.0.2.${index + 1}\n`).join("\n"));
  const opened: string[] = [];
  await page.route("**/api/v1/terminal/sessions", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    opened.push((route.request().postDataJSON() as { alias: string }).alias);
    await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ code: "operation_failed", message: "not in this test" }) });
  });
  await openApplication(page, installation);
  await openSection(page, "Home");
  const search = page.getByRole("searchbox", { name: "Search connections" });

  await search.fill("pelican");
  await page.keyboard.press("ArrowUp");
  const last = page.getByRole("button", { name: /^Connect to pelican-60\./ });
  await expect(last).toHaveAttribute("aria-pressed", "true");
  await expect(last).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("ArrowDown");
  const first = page.getByRole("button", { name: /^Connect to pelican-1\./ });
  await expect(first).toBeInViewport({ ratio: 1 });
  // 上に張り付いた検索の下に隠れない。
  const [searchBox, firstBox] = [await search.boundingBox(), await first.boundingBox()];
  expect(firstBox!.y).toBeGreaterThan(searchBox!.y + searchBox!.height);

  await search.fill("pelican-42");
  await page.keyboard.press("Enter");
  await expect.poll(() => opened).toEqual(["pelican-42"]);
});

test("shows a connection's whole name on a narrow phone, with its group and when it was last connected", async ({ page, installation }) => {
  const names = ["pelican-fukuoka-api-10", "pelican-fukuoka-production-database-primary-0001"];
  for (const [index, name] of names.entries()) {
    await installation.write(`connections/fleet-fukuoka-production/${name}.conf`, `Host ${name}\n  HostName 192.0.2.${index + 1}\n  User deploy\n`);
  }
  await installation.write("config", "Include connections/*/*.conf\n");
  await installation.write("sshc/recent-connections.json", JSON.stringify({
    schemaVersion: 1,
    entries: names.map((alias) => ({ alias, lastConnectedAt: "2026-08-24T15:30:00Z" })),
  }));
  await page.setViewportSize({ width: 360, height: 800 });
  await openApplication(page, installation);
  const list = page.getByRole("list", { name: "Available connections" });
  for (const layout of ["Panel", "List"]) {
    await page.getByRole("group", { name: "Connection layout" }).getByRole("button", { name: layout }).click();
    for (const name of names) {
      const card = list.getByRole("listitem").filter({ hasText: name });
      const shown = card.getByText(name, { exact: true });
      expect(await shown.evaluate((element) => element.scrollWidth - element.clientWidth), `${layout}: ${name}`).toBeLessThanOrEqual(0);
      const [cardBox, nameBox] = [await card.boundingBox(), await shown.boundingBox()];
      expect(nameBox!.x + nameBox!.width, `${layout}: ${name}`).toBeLessThanOrEqual(cardBox!.x + cardBox!.width);
      await expect(card.getByText("fleet-fukuoka-production", { exact: true })).toBeVisible();
    }
  }
});

test("the list of Home on a phone puts more connections on the screen than the panels", async ({ page, installation }) => {
  await installation.write("config", Array.from({ length: 40 }, (_, index) => `Host pelican-${index + 1}\n  HostName 192.0.2.${index + 1}\n`).join("\n"));
  await page.setViewportSize({ width: 412, height: 842 });
  await openApplication(page, installation);
  const layouts = page.getByRole("group", { name: "Connection layout" });
  const card = page.getByRole("listitem").filter({ has: page.getByRole("button", { name: /^Connect to pelican-1\./ }) });
  // 1行の高さは、次の行の始まりまでで比べる。間を空けて詰まって見せるだけにしないため。
  const next = page.getByRole("listitem").filter({ has: page.getByRole("button", { name: /^Connect to pelican-2\./ }) });
  const rowHeight = async () => (await next.boundingBox())!.y - (await card.boundingBox())!.y;
  await layouts.getByRole("button", { name: "Panel" }).click();
  const panel = await rowHeight();
  await layouts.getByRole("button", { name: "List" }).click();
  const listed = await rowHeight();
  expect(listed).toBeLessThanOrEqual(panel * 0.7);
  // 指で押せる高さは残す。
  expect(listed).toBeGreaterThanOrEqual(44);
});

test("offers the ways to begin while there is no connection, and each tile goes there", async ({
  page,
  installation,
}) => {
  await installation.write("config", "");
  await openApplication(page, installation);
  await openSection(page, "Home");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { name: "Get started" })).toBeVisible();

  await main.getByRole("button", { name: /^Open SSH Config/ }).click();
  await expect(page).toHaveURL(/\/config/);

  await openSection(page, "Home");
  await main.getByRole("button", { name: /^Receive by sync/ }).click();
  await expect(page).toHaveURL(/\/sync/);

  await openSection(page, "Home");
  await main.getByRole("button", { name: /^Add connection/ }).click();
  await expect(page.getByRole("form", { name: "New connection" })).toBeVisible();

  await openSection(page, "Home");
  await main.getByRole("button", { name: "Open a local shell", exact: true }).click();
  await expect(page).toHaveURL(/\/terminal/);
  await expect(terminalRoot(page)).toBeVisible();
});

test("asks for attention to a line OpenSSH cannot read and shows it in SSH Config", async ({
  page,
  installation,
}) => {
  await installation.write("conf.d/20-typo.conf", "Host typo-host\n\tHostNmae 192.0.2.77\n\tUser deploy\n");
  await openApplication(page, installation);

  const attention = page.getByRole("region", { name: "Needs attention" });
  await expect(attention).toContainText("The SSH configuration files have 1 problem(s).");
  await attention.getByRole("button", { name: "Open SSH Config" }).click();

  await expect(page.getByRole("heading", { name: "Diagnostics: 1" })).toBeVisible();
  await expect(page.getByText(
    "OpenSSH cannot read this line (HostNmae). While it is there, OpenSSH reads none of the configuration " +
      "and the ssh command stops working (conf.d/20-typo.conf:2)",
    { exact: true },
  )).toBeVisible();
});

test("requires a double click for a mouse", async ({
  page,
  installation,
}) => {
  const opened: unknown[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/api/v1/terminal/sessions" && request.method() === "POST") {
      opened.push(request.postDataJSON());
    }
  });
  await openApplication(page, installation);

  const bastion = page.getByRole("button", { name: /^Connect to bastion\./ });
  await bastion.click();
  expect(opened).toEqual([]);
  await bastion.dblclick();
  await expect.poll(() => opened).toEqual([expect.objectContaining({ kind: "ssh", alias: "bastion" })]);
});

test("opens the action menu without connecting, then keeps settings and connect distinct", async ({
  page,
  installation,
}) => {
  const opened: unknown[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/api/v1/terminal/sessions" && request.method() === "POST") {
      opened.push(request.postDataJSON());
    }
  });
  await openApplication(page, installation);

  await page.getByRole("button", { name: "Actions for bastion" }).click();
  expect(opened).toEqual([]);
  await page.getByRole("menuitem", { name: "Open connection settings" }).click();
  await expect(page).toHaveURL(/\/connections\/servers\?path=config&host=bastion&panel=basic$/);
  await expect(page.getByRole("tab", { name: "Basic" })).toHaveAttribute("aria-selected", "true");
  expect(opened).toEqual([]);

  await openSection(page, "Home");
  await page.getByRole("button", { name: "Actions for bastion" }).click();
  await page.getByRole("menuitem", { name: "Connect", exact: true }).click();
  await expect.poll(() => opened).toEqual([expect.objectContaining({ kind: "ssh", alias: "bastion" })]);
});

// manyConnections は、Home の一覧が画面に収まらないだけの接続先。
const manyConnections = Array.from({ length: 40 }, (_, index) => `Host web-${String(index + 1).padStart(2, "0")}\n\tHostName 198.51.100.${String(index + 10)}\n`).join("\n");

// scrollHomeToEnd は、Home をスクロールする枠を一番下まで送る。
async function scrollHomeToEnd(page: Page) {
  await page.getByRole("list", { name: "Available connections" }).evaluate((list) => {
    let scroller: HTMLElement | null = list.parentElement;
    while (scroller !== null && getComputedStyle(scroller).overflowY !== "auto") scroller = scroller.parentElement;
    scroller?.scrollTo({ top: scroller.scrollHeight });
  });
}

// pinnedTopShowsOverTheList は、張り付いた見出しの部分が、下を流れるカードより上に描かれているか。検索欄の真ん中を
// 指したときに、カードではなく検索欄が答えれば、見出しは隠れていない。
async function pinnedTopShowsOverTheList(page: Page): Promise<boolean> {
  return page.getByRole("searchbox", { name: "Search connections" }).evaluate((search) => {
    const box = search.getBoundingClientRect();
    return document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2) === search;
  });
}

test("keeps the heading, the search and the view switch at the top while the connections scroll", async ({ page, installation }) => {
  await installation.write("conf.d/20-web.conf", manyConnections);
  await page.setViewportSize({ width: 1280, height: 720 });
  await openApplication(page, installation);
  await expect(page.getByRole("list", { name: "Available connections" }).getByRole("listitem")).not.toHaveCount(0);

  await scrollHomeToEnd(page);
  await expect(page.getByRole("list", { name: "Available connections" }).getByRole("listitem").last()).toBeInViewport();
  await expect(page.getByRole("heading", { name: "Home" })).toBeInViewport();
  await expect(page.getByRole("button", { name: "Manage connections" })).toBeInViewport();
  await expect(page.getByRole("searchbox", { name: "Search connections" })).toBeInViewport();
  await expect(page.getByRole("group", { name: "Connection layout" })).toBeInViewport();
  expect(await pinnedTopShowsOverTheList(page)).toBe(true);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 411, height: 914 }, hasTouch: true, isMobile: true });

  test("keeps many groups on one line that scrolls, so the connections stay on the first screen", async ({ page, installation }) => {
    const groups = Array.from({ length: 14 }, (_, index) => `group-${index + 1}`);
    await installation.write("config", [
      "# >>> sshc groups (generated). Child groups first: OpenSSH keeps the first value it reads.",
      "# Edit through the UI; lines between these markers are replaced on the next save.",
      ...groups.map((name) => `Include connections/${name}/*.conf`),
      "Include groups.sshc.conf",
      "# <<< sshc groups",
      "",
    ].join("\n"));
    await installation.write("groups.sshc.conf", "");
    for (const name of groups) {
      await installation.write(`connections/${name}/hosts.conf`, `Host ${name}-web\n\tHostName 198.51.100.1\n`);
    }
    await openApplication(page, installation);

    const row = page.getByRole("group", { name: "Filter connections by group" });
    await expect(row.getByRole("button")).toHaveCount(groups.length);
    const tops = await row.getByRole("button").evaluateAll((chips) => chips.map((chip) => chip.getBoundingClientRect().top));
    expect(new Set(tops).size).toBe(1);
    expect(await row.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(page.getByRole("list", { name: "Available connections" }).getByRole("listitem").first()).toBeInViewport();
  });

  // スマホでは、見出しと［Connectionsを管理］は上のバーにあるので、検索から件数の行までが張り付く。
  test("keeps the search and the view switch under the top bar while the connections scroll", async ({ page, installation }) => {
    await installation.write("conf.d/20-web.conf", manyConnections);
    await openApplication(page, installation);
    await expect(page.getByRole("list", { name: "Available connections" }).getByRole("listitem")).not.toHaveCount(0);

    await scrollHomeToEnd(page);
    await expect(page.getByRole("list", { name: "Available connections" }).getByRole("listitem").last()).toBeInViewport();
    await expect(page.getByRole("searchbox", { name: "Search connections" })).toBeInViewport();
    await expect(page.getByRole("group", { name: "Connection layout" })).toBeInViewport();
    expect(await pinnedTopShowsOverTheList(page)).toBe(true);
  });
});

test("a connection opened from Home with no session open shows its terminal, not Home again", async ({ page, installation }) => {
  await openApplication(page, installation);
  await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
  const bastion = page.getByRole("list", { name: "Available connections" }).getByRole("listitem").filter({ hasText: "bastion" });
  await bastion.dblclick();
  await expect(page.getByRole("region", { name: /^Terminal for / })).toBeVisible();
  await expect(page).toHaveURL(/\/terminal$/u);
  // It stays: the list of sessions read after the session was shown still holds it.
  await page.waitForTimeout(sessionListRereadsMs);
  await expect(page).toHaveURL(/\/terminal$/u);
});

test("スマホのHomeのマシンの行は、折り返しても行末に区切りの点を残さない", async ({ page, installation }) => {
  await page.route("**/api/v1/terminal/machine", (route) => route.fulfill({
    json: { hostname: "mirage", os: "linux", uptimeSeconds: 3 * 86_400, cpuPercent: 12, memoryTotalBytes: 32 * 2 ** 30, memoryUsedBytes: 9 * 2 ** 30 },
  }));
  await openApplication(page, installation);
  const machine = page.getByLabel("The machine new shells open on", { exact: true });
  await expect(machine).toContainText("mirage · Linux");
  expect(await separatorsWithoutBothSides(machine)).toBe(0);

  await page.setViewportSize({ width: 360, height: 740 });
  await machine.scrollIntoViewIfNeeded();
  await expect.poll(async () => (await machine.boundingBox())!.height).toBeGreaterThan(30);
  expect(await separatorsWithoutBothSides(machine)).toBe(0);
});

test("スマホのHomeのマシンの行は、幅に収まらない長いホスト名も、折り返して最後まで見せる", async ({ page, installation }) => {
  await page.route("**/api/v1/terminal/machine", (route) => route.fulfill({
    json: { hostname: `mirage${"0123456789".repeat(6)}`, os: "linux", uptimeSeconds: 86_400, cpuPercent: 12, memoryTotalBytes: 2 ** 30, memoryUsedBytes: 2 ** 29 },
  }));
  await page.setViewportSize({ width: 360, height: 740 });
  await openApplication(page, installation);
  const machine = page.getByLabel("The machine new shells open on", { exact: true });
  await expect(machine).toContainText("Linux");
  const hiddenWidth = await machine.evaluate((line) => line.scrollWidth - line.clientWidth);
  expect(hiddenWidth).toBe(0);
});
