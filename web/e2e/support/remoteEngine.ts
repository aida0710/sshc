import type { Page } from "@playwright/test";

// serveEngineFromThisMachine makes the browser see an engine on an SSH host, which the suite does not have, by sending
// its terminal requests to this machine's engine: the two have the same API. The requests are redirected in the page
// because the engine accepts only the browser's own same-origin requests.
//
// otherEngines は、一覧に並べるだけのほかのリモートセッションである。どれもつながっていて、セッションを持たない。
export async function serveEngineFromThisMachine(page: Page, { alias, otherEngines = [] }: { alias: string; otherEngines?: readonly string[] }) {
  await page.addInitScript(({ alias }) => {
    const toThisMachine = (url: string) => url.replace(`/engines/${alias}/`, "/");
    const RealWebSocket = window.WebSocket;
    window.WebSocket = class extends RealWebSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(toThisMachine(String(url)), protocols);
      }
    };
    const realFetch = window.fetch.bind(window);
    window.fetch = (input, init) => (input instanceof Request ? realFetch(new Request(toThisMachine(input.url), input), init) : realFetch(toThisMachine(String(input)), init));
  }, { alias });
  await page.route("**/api/v1/engines", async (route) => {
    await route.fulfill({ json: { engines: [...otherEngines, alias].map((engine) => ({ id: engine, alias: engine, connected: true })) } });
  });
  for (const other of otherEngines) {
    await page.route(`**/api/v1/engines/${other}/**`, async (route) => {
      await route.fulfill({ json: { sessions: [], maxSessions: 50 } });
    });
  }
}
