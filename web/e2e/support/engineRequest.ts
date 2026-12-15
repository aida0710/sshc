import type { Page } from "@playwright/test";

// callEngine は、画面で用意すると長くなる前提（Vault の値など）を、サインインした画面と同じ API で書く。断られたら失敗する。
export async function callEngine(page: Page, request: { method: string; path: string; body: unknown }): Promise<void> {
  const failure = await page.evaluate(async ({ method, path, body }) => {
    const csrf = window.sessionStorage.getItem("sshc.session.csrf") ?? "";
    const response = await fetch(path, {
      method,
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-SSHC-CSRF": csrf },
      body: JSON.stringify(body),
    });
    return response.ok ? "" : `${method} ${path} answered ${response.status}: ${await response.text()}`;
  }, request);
  if (failure !== "") throw new Error(failure);
}
