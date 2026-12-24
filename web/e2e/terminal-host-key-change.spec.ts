import { expect, openApplication, openSection, test } from "./support/environment";

// e2eには鍵の変わったSSHサーバーが無いので、断られた接続はセッションの一覧の答えで真似る。行の削除は、本物の
// エンジンと本物のknown_hostsで行う。エンジンが鍵をどう比べるかは、sshclientのテストで確かめる。
const offered = "SHA256:ZncdGvxXvUJOYNkbZuT4Ew+KkguCa24nYGfahfgoh+E";
const oldHost = "203.0.113.10";

type Engine = { reconnects: number };

// newKeyQuestion は、古い鍵を削除してつなぎ直した接続が、今回の鍵を受け入れるかを尋ねているセッションの状態である。
const newKeyQuestion = {
  state: "connecting", problem: "",
  hostKeyQuestion: { alias: "bastion", hostName: oldHost, keyType: "ssh-ed25519", fingerprint: offered },
};

// refuseForChangedKey は、known_hostsに実際にある行と違う鍵を提示されて、終わったセッションを真似る。reconnected は、
// つなぎ直したあとのセッションの状態である。
async function refuseForChangedKey(page: import("@playwright/test").Page, reconnected: Record<string, unknown> = { state: "connected", problem: "" }): Promise<Engine> {
  const engine: Engine = { reconnects: 0 };
  let change: Record<string, unknown> | undefined;
  await page.route("**/api/v1/terminal/sessions**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/stream")) {
      await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ streamTicket: "host-key-change" }) });
      return;
    }
    const refused = {
      id: "host-key-change", kind: "ssh", workspaceId: "default", alias: "bastion", title: "bastion",
      startedAt: "2026-12-01T00:00:00Z", problem: "host_key_changed", forwards: [],
    };
    if (path.endsWith("/reconnect")) {
      engine.reconnects += 1;
      await route.fulfill({ json: { ...refused, state: "connecting", problem: "" } });
      return;
    }
    if (change === undefined) {
      const listing = await page.evaluate(async () => {
        const csrf = window.sessionStorage.getItem("sshc.session.csrf") ?? "";
        const response = await fetch("/api/v1/known-hosts", { credentials: "same-origin", headers: { "X-SSHC-CSRF": csrf } });
        return await response.json() as { path: string; entries: { line: number; digest: string; hosts: string[]; keyType: string; fingerprint: string }[] };
      });
      const saved = listing.entries.find((entry) => entry.hosts.includes(oldHost))!;
      change = {
        alias: "bastion", hostName: oldHost, keyType: "ssh-ed25519", fingerprint: offered,
        savedKeys: [{ path: listing.path, line: saved.line, digest: saved.digest, hosts: saved.hosts, hashed: false, keyType: saved.keyType, fingerprint: saved.fingerprint, deletable: true }],
      };
    }
    const session = engine.reconnects > 0
      ? { ...refused, ...reconnected }
      : { ...refused, state: "exited", exited: { code: 255, signal: "", at: "2026-12-01T00:00:01Z" }, hostKeyChange: change };
    await route.fulfill({ json: { sessions: [session], maxSessions: 12 } });
  });
  await page.routeWebSocket("**/terminal/stream?**", (socket) => { socket.send(Buffer.from("[sshc] The host key changed.\r\n")); });
  return engine;
}

test("removes the old host key and reconnects only after the person confirmed it", async ({ page, installation }) => {
  const engine = await refuseForChangedKey(page);
  await openApplication(page, installation);
  await openSection(page, "Terminal");

  const screen = page.getByRole("region", { name: /^Terminal for / });
  const card = screen.getByRole("region", { name: "The host key of bastion changed" });
  await expect(card).toContainText(`ED25519 ${offered}`);
  await expect(card).toContainText(`known_hosts line 1 · ${oldHost}`);
  // フォーカスはボタンでなく枠が受け取る。ターミナルに打つつもりのEnterで、鍵を削除しないためである。
  await expect(card).toBeFocused();
  await page.keyboard.press("Enter");
  expect(await installation.read("known_hosts")).toContain(oldHost);

  await card.getByRole("button", { name: "Remove old key and reconnect" }).click();
  await expect.poll(() => engine.reconnects).toBe(1);
  expect(await installation.read("known_hosts")).not.toContain(oldHost);
  await expect(card).toBeHidden();
});

test("古い鍵を削除してつなぎ直すと、初めての接続先ではなく、新しい鍵として受け入れるかを尋ねる", async ({ page, installation }) => {
  await refuseForChangedKey(page, newKeyQuestion);
  await openApplication(page, installation);
  await openSection(page, "Terminal");

  const screen = page.getByRole("region", { name: /^Terminal for / });
  await screen.getByRole("button", { name: "Remove old key and reconnect" }).click();

  const card = screen.getByRole("region", { name: "Check the host key of bastion" });
  await expect(card).toContainText("This is the new host key");
  await expect(card).not.toContainText("First connection to this host");
});

test("cancelling keeps the old host key and goes back to the notice", async ({ page, installation }) => {
  const engine = await refuseForChangedKey(page);
  await openApplication(page, installation);
  await openSection(page, "Terminal");

  const screen = page.getByRole("region", { name: /^Terminal for / });
  await screen.getByRole("button", { name: "Cancel", exact: true }).click();

  const review = screen.getByRole("button", { name: "Review key" });
  await expect(review).toBeVisible();
  // 自分で閉じた枠は、ほかの画面へ移って戻っても、開き直すまで閉じたままにする。
  await openSection(page, "Home");
  await openSection(page, "Terminal");
  await expect(review).toBeVisible();
  await review.click();
  await expect(screen.getByRole("region", { name: "The host key of bastion changed" })).toBeVisible();
  expect(await installation.read("known_hosts")).toContain(oldHost);
  expect(engine.reconnects).toBe(0);
});
