import { expect, openApplication, openLocalShell, test } from "./support/environment";
import { standardPresetMetadata } from "./support/settings";
import { drawnFontFamily } from "./support/terminal";

async function openShell(page: Parameters<typeof openApplication>[0], installation: Parameters<typeof openApplication>[1]) {
  await openApplication(page, installation);
  await openLocalShell(page);
  await expect(page.getByRole("region", { name: /^Terminal for / })).toContainText(/[$#%>]/, { timeout: 20_000 });
}

test("名前で書いたフォントの並びがあれば、その並びを先頭に置いて描く", async ({ page, installation }) => {
  await installation.write("sshc/metadata.json", standardPresetMetadata({ terminal: { appearance: { fontFamily: "DejaVu Sans Mono, Liberation Mono" } } }));
  await openShell(page, installation);

  await expect.poll(() => drawnFontFamily(page)).toMatch(/^"DejaVu Sans Mono", "Liberation Mono", /);
});

for (const [theme, palette] of [["light", "github-light"], ["dark", "dracula"]] as const) {
  test(`画面のテーマが${theme === "light" ? "ライト" : "ダーク"}なら、${palette}の配色で描く`, async ({ page, installation }) => {
    await installation.write("sshc/metadata.json", standardPresetMetadata({
      appearance: { theme },
      terminal: { appearance: { palette: "dracula", lightPalette: "github-light" } },
    }));
    await openShell(page, installation);

    await expect(page.locator("[data-terminal-host]").first()).toHaveAttribute("data-term-palette", palette);
  });
}
