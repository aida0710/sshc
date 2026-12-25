import type { Page } from "@playwright/test";

export type DroppableTerminal = {
  // drop は、画面と sshcエンジンのあいだのつながりを切る。
  drop: () => void;
  // refuseLink は、切れたあとのつなぎ直しを断り続ける。知らせが「接続が切断されました」のまま残る。
  refuseLink: () => void;
};

// serveDroppableTerminal は、alias のセッションを1つ答え、そのターミナルのつながりを試験が切れるようにする。
// losesOutputWhileDropped なら、つなぎ直したときに、切れていたあいだの出力が残っていないと答える。
export async function serveDroppableTerminal(page: Page, { alias, losesOutputWhileDropped = false }: {
  alias: string;
  losesOutputWhileDropped?: boolean;
}): Promise<DroppableTerminal> {
  const session = {
    id: `droppable-${alias}`, kind: "ssh", workspaceId: "default", alias, title: alias,
    startedAt: "2026-08-26T01:00:00Z", state: "connected", problem: "", forwards: [],
  };
  let ticket = 0;
  let refusing = false;
  let dropCurrent: () => void = () => undefined;
  await page.route("**/api/v1/terminal/sessions**", async (route) => {
    if (!new URL(route.request().url()).pathname.endsWith("/stream")) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ sessions: [session], maxSessions: 12 }) });
      return;
    }
    if (refusing) {
      await route.abort();
      return;
    }
    ticket += 1;
    await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ streamTicket: `droppable-${ticket}` }) });
  });
  await page.routeWebSocket("**/terminal/stream?**", (socket) => {
    const first = new URL(socket.url()).searchParams.get("ticket") === "droppable-1";
    const output = Buffer.from(first ? `${alias} $ ` : `\r\n${alias} $ `);
    // 切れる前に受け取った所より先から始まるときが、そのあいだの出力を失ったときである。
    const start = first ? 0 : losesOutputWhileDropped ? 400_000 : `${alias} $ `.length;
    socket.send(JSON.stringify({ replay: { start, next: start + output.length, end: start + output.length, truncated: !first && losesOutputWhileDropped } }));
    socket.send(output);
    dropCurrent = () => void socket.close({ code: 1011 });
  });
  return {
    drop: () => dropCurrent(),
    refuseLink: () => { refusing = true; },
  };
}
