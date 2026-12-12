import { expect, openApplication, openLocalShell, test } from "./support/environment";
import { saveEverything } from "./support/saveBar";
import { chooseColourScheme, metadataSchemaVersion } from "./support/settings";

const harbor = {
  id: "5f3a9c",
  name: "Harbor",
  colors: {
    background: "#101418", foreground: "#d8dee9", cursor: "#ffcc00", selection: "#2e3440",
    black: "#3b4252", red: "#bf616a", green: "#a3be8c", yellow: "#ebcb8b", blue: "#81a1c1", magenta: "#b48ead", cyan: "#88c0d0", white: "#e5e9f0",
    brightBlack: "#4c566a", brightRed: "#d08770", brightGreen: "#b5d19c", brightYellow: "#f0d399", brightBlue: "#8fbcbb", brightMagenta: "#c895bf", brightCyan: "#93ccdc", brightWhite: "#eceff4",
  },
};

type StoredMetadata = { terminalPalettes?: { id: string; name: string; colors: Record<string, string> }[]; presets: { terminal?: { appearance?: { palette?: string } } }[] };

async function storedMetadata(installation: { read(relative: string): Promise<string> }): Promise<StoredMetadata> {
  return JSON.parse(await installation.read("sshc/metadata.json")) as StoredMetadata;
}

test("自作の配色を選んでいれば、その色でターミナルを描く", async ({ page, installation }) => {
  await installation.write("sshc/metadata.json", JSON.stringify({
    schemaVersion: metadataSchemaVersion,
    terminalPalettes: [harbor],
    presets: [{ id: "default", terminal: { appearance: { palette: harbor.id } } }],
  }));
  await openApplication(page, installation);
  await openLocalShell(page);
  const host = page.locator("[data-terminal-host]").first();

  await expect.poll(() => host.evaluate((element) => getComputedStyle(element).getPropertyValue("--ui-term-bg").trim())).toBe("#101418");
  await expect(host).not.toHaveAttribute("data-term-palette");
});

test("今の色から新しい配色を作り、色を変えて保存すると、配色とその選択が保存される", async ({ page, installation }) => {
  await openApplication(page, installation);
  await page.goto(new URL("/settings/terminal", page.url()).href);
  await page.getByRole("button", { name: "New colour scheme", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Colour scheme name" })).toHaveValue("Colour scheme 1");
  await page.getByRole("textbox", { name: "Colour scheme name" }).fill("Night harbor");
  await page.getByLabel("Red", { exact: true }).fill("#ff0000");
  await saveEverything(page);

  const metadata = await storedMetadata(installation);
  expect(metadata.terminalPalettes).toHaveLength(1);
  expect(metadata.terminalPalettes?.[0]).toMatchObject({ name: "Night harbor", colors: { red: "#ff0000" } });
  expect(metadata.presets[0]?.terminal?.appearance?.palette).toBe(metadata.terminalPalettes?.[0]?.id);
});

test("kitty の配色のファイルを取り込むと、ファイルの名前の配色ができて選ばれる", async ({ page, installation }) => {
  const ansi = Object.values(harbor.colors).slice(4);
  const text = ["background #101418", "foreground #d8dee9", ...ansi.map((color, index) => `color${index} ${color}`)].join("\n");
  await openApplication(page, installation);
  await page.goto(new URL("/settings/terminal", page.url()).href);
  await page.locator('[data-setting="custom-palettes"] input[type="file"]').setInputFiles({ name: "harbor.conf", mimeType: "text/plain", buffer: Buffer.from(text) });
  await expect(page.getByRole("textbox", { name: "Colour scheme name" })).toHaveValue("harbor");
  await saveEverything(page);

  const metadata = await storedMetadata(installation);
  expect(metadata.terminalPalettes?.[0]).toMatchObject({ name: "harbor", colors: { background: "#101418", blue: harbor.colors.blue } });
});

test("配色として読めないファイルは、取り込まずに理由を出す", async ({ page, installation }) => {
  await openApplication(page, installation);
  await page.goto(new URL("/settings/terminal", page.url()).href);
  await page.locator('[data-setting="custom-palettes"] input[type="file"]').setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });

  await expect(page.getByText(/could not be read as a colour scheme/)).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Colour scheme name" })).toHaveCount(0);
});

test("用意した配色を選んで複製すると、その色で名前の付いた自作の配色ができて選ばれる", async ({ page, installation }) => {
  await openApplication(page, installation);
  await page.goto(new URL("/settings/terminal", page.url()).href);
  const region = page.getByRole("region", { name: "Terminal" });
  await chooseColourScheme(region, "Dracula");
  // 用意した配色は変えられないので、名前の欄は無い。
  await expect(region.getByRole("textbox", { name: "Colour scheme name" })).toHaveCount(0);
  await region.getByRole("button", { name: "Duplicate", exact: true }).click();
  await expect(region.getByRole("textbox", { name: "Colour scheme name" })).toHaveValue("Copy of Dracula");
  await saveEverything(page);

  const metadata = await storedMetadata(installation);
  expect(metadata.terminalPalettes?.[0]).toMatchObject({ name: "Copy of Dracula", colors: { background: "#282a36", red: "#ff5555" } });
  expect(metadata.presets[0]?.terminal?.appearance?.palette).toBe(metadata.terminalPalettes?.[0]?.id);
});

test("自作の配色の色を変えると、保存する前に配色の区画の見本がその色になる", async ({ page, installation }) => {
  await installation.write("sshc/metadata.json", JSON.stringify({
    schemaVersion: metadataSchemaVersion,
    terminalPalettes: [harbor],
    presets: [{ id: "default", terminal: { appearance: { palette: harbor.id } } }],
  }));
  await openApplication(page, installation);
  await page.goto(new URL("/settings/terminal", page.url()).href);
  const preview = page.locator("[data-terminal-preview]").first();
  const sampleRed = () => preview.evaluate((element) => getComputedStyle(element).getPropertyValue("--ui-term-red").trim());
  await expect.poll(sampleRed).toBe(harbor.colors.red);

  await page.getByLabel("Red", { exact: true }).fill("#ff0000");

  await expect.poll(sampleRed).toBe("#ff0000");
});

test("配色を既定に戻すと、画面のテーマに従うカードが選ばれ、そこにフォーカスが移る", async ({ page, installation }) => {
  await openApplication(page, installation);
  await page.goto(new URL("/settings/terminal", page.url()).href);
  const region = page.getByRole("region", { name: "Terminal" });
  await chooseColourScheme(region, "Nord");
  await region.getByRole("radiogroup", { name: "Colour scheme", exact: true }).hover();
  await region.getByRole("button", { name: "Reset Colour scheme to default" }).click();

  const followTheme = region.getByRole("radio", { name: "Follow the application theme" });
  await expect(followTheme).toBeChecked();
  await expect(followTheme).toBeFocused();
});
