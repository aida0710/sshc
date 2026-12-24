import type { Page } from "@playwright/test";

const session = {
  id: "search-fixture",
  kind: "ssh", workspaceId: "default",
  alias: "pelican",
  title: "pelican",
  startedAt: "2026-12-23T00:00:00Z",
  state: "connected",
  problem: "",
  forwards: [],
};

// playTerminal は、sshcエンジンの代わりに、output を出したきりの SSH のセッションを1つ見せる。画面の大きさや
// シェルに左右されない、決まった行の画面が要るテストに使う。state で、終わったセッションなど、別の状態にする。返す関数で、
// 続きの出力を送る。
export async function playTerminal(page: Page, output: string, state: Record<string, unknown> = {}): Promise<(more: string) => void> {
  let send: (more: string) => void = () => { throw new Error("the terminal has not attached yet"); };
  await page.route("**/api/v1/terminal/sessions**", async (route) => {
    if (new URL(route.request().url()).pathname.endsWith("/stream")) {
      await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ streamTicket: "fixture" }) });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ sessions: [{ ...session, ...state }], maxSessions: 12 }) });
  });
  await page.routeWebSocket("**/terminal/stream?**", (socket) => {
    send = (more) => socket.send(Buffer.from(more));
    send(output);
  });
  return (more) => send(more);
}
