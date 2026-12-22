import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Locator, Page } from "@playwright/test";
import { expect, openApplication, openLocalShell, openSection, test } from "./support/environment";
import { samplePNG } from "./support/images";
import { drawnRowsIn, drawnSpan, terminalKeyboard, terminalScreen, waitForTerminalLayout } from "./support/terminal";

// recordedFrameMs は、録画する動画の1フレームの長さ（30 フレーム毎秒）である。
const recordedFrameMs = 33;

const visualDirectory = process.env.SSHC_VISUAL_DIR;

function previewPrintedPath(page: Page, text: string) {
  return previewPathIn(page, drawnSpan(page, text).last(), text);
}

// previewPathIn は、ターミナルが描いた path の中の、text の最後の文字を押す。
async function previewPathIn(page: Page, path: Locator, text: string) {
  await expect(path).toBeVisible();
  await waitForTerminalLayout(page);
  const bounds = await path.evaluate((element, text) => {
    const node = element.firstChild;
    if (node === null) throw new Error("the printed path has no text");
    const end = (node.textContent ?? "").lastIndexOf(text) + text.length;
    const range = document.createRange();
    range.setStart(node, end - 1);
    range.setEnd(node, end);
    const rectangle = range.getBoundingClientRect();
    return { x: rectangle.x, y: rectangle.y, width: rectangle.width, height: rectangle.height };
  }, text);
  // xterm's screen receives pointer events above its DOM text rows.
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await expect(terminalScreen(page)).toHaveClass(/xterm-cursor-pointer/u);
  // A click opens the preview at once, without a menu to choose it from first.
  await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await expect(page.getByRole("dialog", { name: "Terminal link actions" })).toHaveCount(0);
}

// The engine's terminal list and stream are replaced so the shell prints one
// known line; the preview itself is read by the real engine from its machine.
async function mockShellPrinting(page: Page, output: string, session: Record<string, unknown> = {}) {
  await page.route("**/api/v1/terminal/sessions**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/stream")) {
      await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ streamTicket: "image-path" }) });
      return;
    }
    if (path.endsWith("/directory")) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ path: "/srv/project" }) });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        sessions: [{
          id: "image-path", kind: "shell", workspaceId: "default", title: "claude", startedAt: "2026-10-23T00:00:00Z",
          state: "connected", problem: "", forwards: [], ...session,
        }],
        maxSessions: 50,
      }),
    });
  });
  await page.routeWebSocket("**/terminal/stream?**", (socket) => {
    socket.send(Buffer.from(output));
  });
}

test("previews the image a local shell printed the path of", async ({ page, installation }) => {
  const imagePath = join(installation.home, "shot.png");
  const laterPath = join(installation.home, "later.png");
  test.skip(!imagePath.startsWith("/"), "terminal paths are detected only when they start with /");
  await writeFile(imagePath, samplePNG());
  await writeFile(laterPath, samplePNG());
  // The line Claude Code prints for an image it sent; the color puts the path
  // in its own span so the test can click it.
  await mockShellPrinting(page, [
    `› [image] \x1b[36m${imagePath}\x1b[0m (1 KB)`,
    `› [image] ${laterPath} (1 KB)`,
  ].join("\r\n"));
  await openApplication(page, installation);
  await openSection(page, "Terminal");

  await previewPrintedPath(page, "shot.png");

  const preview = page.getByRole("dialog", { name: imagePath });
  const image = preview.getByRole("img", { name: "shot.png" });
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(48);

  // The arrow keys step through the other images the terminal printed.
  await page.keyboard.press("ArrowRight");
  const later = page.getByRole("dialog", { name: laterPath });
  await expect(later.getByRole("img", { name: "later.png" })).toBeVisible();
  await expect(later).toContainText("2 / 2");
  if (visualDirectory !== undefined) {
    await page.screenshot({ path: join(visualDirectory, "terminal-path-preview.png") });
  }
  await page.keyboard.press("ArrowLeft");
  await expect(preview.getByRole("img", { name: "shot.png" })).toBeVisible();

  await preview.getByRole("button", { name: "Close" }).click();
  await expect(preview).toBeHidden();
});

test("keeps copying the path and SFTP for a file an SSH session printed in the preview's menu", async ({ page, installation }) => {
  await mockShellPrinting(page, "Wrote \x1b[36m/srv/app/report.md\x1b[0m", { kind: "ssh", alias: "nas", title: "nas" });
  // The host is not reachable from the test; the menu does not wait for the file.
  await page.route("**/api/v1/sftp/**/preview**", (route) => route.fulfill({
    status: 502, contentType: "application/json", body: JSON.stringify({ code: "sftp_connect_failed" }),
  }));
  await openApplication(page, installation);
  await openSection(page, "Terminal");

  await previewPrintedPath(page, "report.md");
  const preview = page.getByRole("dialog", { name: "/srv/app/report.md" });
  await preview.getByRole("button", { name: "Actions for report.md" }).click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem")).toHaveText(["Browse in SFTP", "Edit with SFTP", "Download with SFTP", "Copy full path"]);
  await menu.getByRole("menuitem", { name: "Browse in SFTP" }).click();
  await expect(preview).toBeHidden();
  await expect(page).toHaveURL(/\/files/u);
});

// Each label of the header fits on one line; a squeezed button used to wrap
// its label one character per line on a phone.
async function expectSingleLineLabels(page: Page, dialog: ReturnType<Page["getByRole"]>) {
  for (const name of ["Previous", "Next", "Download", "Close"]) {
    const lines = await dialog.getByRole("button", { name, exact: true }).first().evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return new Set([...range.getClientRects()].map((rectangle) => Math.round(rectangle.top))).size;
    });
    expect(lines, name).toBe(1);
  }
  await expect(dialog.getByText(/^\d+ \/ \d+$/u)).toHaveCount(1);
  if (visualDirectory !== undefined) await page.screenshot({ path: join(visualDirectory, "terminal-file-preview-narrow.png") });
}

test("previews text, SVG and unsupported files the shell printed, and downloads any of them", async ({ page, installation }) => {
  const notesPath = join(installation.home, "notes.md");
  const chartPath = join(installation.home, "chart.svg");
  const bundlePath = join(installation.home, "bundle.zip");
  test.skip(!notesPath.startsWith("/"), "terminal paths are detected only when they start with /");
  await writeFile(notesPath, "# Notes\n\n- first\n");
  await writeFile(chartPath, '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#36c"/></svg>');
  await writeFile(bundlePath, Buffer.from([0x50, 0x4b, 0x03, 0x04, 0xff, 0xfe, 0x00, 0x01]));
  await mockShellPrinting(page, [
    `Wrote \x1b[36m${notesPath}\x1b[0m`,
    `Drew \x1b[36m${chartPath}\x1b[0m`,
    `Packed \x1b[36m${bundlePath}\x1b[0m`,
  ].join("\r\n"));
  await openApplication(page, installation);
  await openSection(page, "Terminal");

  await previewPrintedPath(page, "notes.md");
  const notes = page.getByRole("dialog", { name: notesPath });
  // Markdown stays source in the read-only editor.
  await expect(notes.locator(".monaco-editor .view-lines")).toContainText("# Notes");
  await expect(notes).toContainText("1 / 3");

  await notes.getByRole("button", { name: "Next", exact: true }).click();
  const chart = page.getByRole("dialog", { name: chartPath });
  const drawing = chart.getByRole("img", { name: "chart.svg" });
  await expect(drawing).toBeVisible();
  await expect.poll(() => drawing.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(40);

  await chart.getByRole("button", { name: "Next", exact: true }).click();
  const bundle = page.getByRole("dialog", { name: bundlePath });
  await expect(bundle.getByText("This file type can't be previewed.")).toBeVisible();
  if (visualDirectory !== undefined) await page.screenshot({ path: join(visualDirectory, "terminal-file-preview-unsupported.png") });
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    bundle.getByRole("button", { name: "Download", exact: true }).last().click(),
  ]);
  expect(download.suggestedFilename()).toBe("bundle.zip");
  expect(await readFile(await download.path())).toEqual(await readFile(bundlePath));

  await page.setViewportSize({ width: 390, height: 720 });
  await expectSingleLineLabels(page, bundle);
});

// One second of silence as 8 kHz, 8-bit mono PCM: small, and every browser
// decodes WAV without a codec of its own.
function silentWAV(): Buffer {
  const samples = 8000;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + samples, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(8000, 24);
  header.writeUInt32LE(8000, 28);
  header.writeUInt16LE(1, 32);
  header.writeUInt16LE(8, 34);
  header.write("data", 36);
  header.writeUInt32LE(samples, 40);
  return Buffer.concat([header, Buffer.alloc(samples, 0x80)]);
}

test("plays audio the shell printed and offers the download for a video the browser cannot play", async ({ page, installation }) => {
  const takePath = join(installation.home, "take.wav");
  const clipPath = join(installation.home, "clip.mov");
  test.skip(!takePath.startsWith("/"), "terminal paths are detected only when they start with /");
  await writeFile(takePath, silentWAV());
  await writeFile(clipPath, Buffer.from("not a movie"));
  const mediaRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/v1/sftp/media/")) mediaRequests.push(request.headers()["range"] ?? "");
  });
  await mockShellPrinting(page, [`Recorded \x1b[36m${takePath}\x1b[0m`, `Rendered \x1b[36m${clipPath}\x1b[0m`].join("\r\n"));
  await openApplication(page, installation);
  await openSection(page, "Terminal");

  await previewPrintedPath(page, "take.wav");
  const take = page.getByRole("dialog", { name: takePath });
  const player = take.locator("audio");
  await expect(player).toBeVisible();
  // The engine answered the player's range requests well enough to read the length.
  await expect.poll(() => player.evaluate((element: HTMLAudioElement) => element.duration)).toBeCloseTo(1, 1);
  expect(mediaRequests.length).toBeGreaterThan(0);
  if (visualDirectory !== undefined) await page.screenshot({ path: join(visualDirectory, "terminal-audio-preview.png") });

  await take.getByRole("button", { name: "Next", exact: true }).click();
  const clip = page.getByRole("dialog", { name: clipPath });
  await expect(clip.getByText("This browser can't play this file.")).toBeVisible();
  await expect(clip.getByRole("button", { name: "Download", exact: true })).toHaveCount(2);
});

test("previews an image a real shell printed a path relative to its directory", async ({ page, installation }) => {
  test.skip(process.platform !== "linux", "the engine reads the shell's directory from /proc");
  await mkdir(join(installation.home, "shots"), { recursive: true });
  await writeFile(join(installation.home, "shots", "relative.png"), samplePNG());
  await openApplication(page, installation);
  await openLocalShell(page);
  const screen = page.getByRole("region", { name: /^Terminal for / });
  await expect(screen).toContainText(/[$#%>]/, { timeout: 20_000 });
  await terminalKeyboard(page).focus();
  // The color puts the path in its own span so the test can click it.
  await page.keyboard.type("cd ~ && printf '\\342\\200\\272 [image] \\033[36mshots/relative.png\\033[0m (1 KB)\\n'");
  await page.keyboard.press("Enter");

  await previewPrintedPath(page, "shots/relative.png");

  const preview = page.getByRole("dialog", { name: join(installation.home, "shots", "relative.png") });
  await expect(preview.getByRole("img", { name: "relative.png" })).toBeVisible();
});

test("previews ~/ images printed by a real shell away from home and navigates between them", async ({ page, installation }) => {
  test.skip(process.platform === "win32", "this command uses a POSIX shell");
  await mkdir(join(installation.home, "shots"), { recursive: true });
  await mkdir(join(installation.home, "work"), { recursive: true });
  await writeFile(join(installation.home, "shots", "x.png"), samplePNG());
  await writeFile(join(installation.home, "shots", "later.png"), samplePNG());
  await openApplication(page, installation);
  await openLocalShell(page);
  const screen = page.getByRole("region", { name: /^Terminal for / });
  await expect(screen).toContainText(/[$#%>]/, { timeout: 20_000 });
  await terminalKeyboard(page).focus();
  // Quoting preserves the literal ~ in the output. Unquoted echo expands it
  // in the shell and only exercises the existing absolute-path support.
  await page.keyboard.type("cd ~/work && clear && echo '~/shots/x.png' && echo '~/shots/later.png' && echo ~/shots/x.png");
  await page.keyboard.press("Enter");
  await previewPrintedPath(page, "~/shots/x.png");

  const firstPath = join(installation.home, "shots", "x.png");
  const preview = page.getByRole("dialog", { name: firstPath, exact: true });
  const image = preview.getByRole("img", { name: "x.png", exact: true });
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(48);
  await expect(preview).toContainText("1 / 2");
  await page.keyboard.press("ArrowRight");
  const later = page.getByRole("dialog", { name: join(installation.home, "shots", "later.png"), exact: true });
  await expect(later.getByRole("img", { name: "later.png" })).toBeVisible();
  await expect(later).toContainText("2 / 2");
  await page.keyboard.press("ArrowLeft");
  await expect(image).toBeVisible();
  if (visualDirectory !== undefined) {
    await page.screenshot({ path: join(visualDirectory, "terminal-tilde-path-preview.png") });
  }
  await preview.getByRole("button", { name: "Close" }).click();
  await expect(preview).toBeHidden();
  await previewPrintedPath(page, "x.png");
  await expect(image).toBeVisible();
});

test("explains a failed home lookup without treating ~/ as relative to cwd", async ({ page, installation }) => {
  await mockShellPrinting(page, "[image] \x1b[36m~/shots/x.png\x1b[0m (1 KB)");
  await page.route("**/api/v1/sftp/local/entries?path=~", (route) => route.fulfill({
    status: 404, contentType: "application/json", body: JSON.stringify({ code: "sftp_not_found" }),
  }));
  const previews: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith("/preview")) previews.push(request.url());
  });
  await openApplication(page, installation);
  await openSection(page, "Terminal");
  await previewPrintedPath(page, "~/shots/x.png");
  await expect(page.getByText("Cannot open this path because the session's home folder could not be read. Try a full path.")).toBeVisible();
  expect(previews).toEqual([]);
});

function shellQuote(text: string): string {
  return "'" + text.replaceAll("'", "'\\''") + "'";
}

test("opens Unicode and spaced image paths from a real shell and uses the same paths for navigation", async ({ page, installation }) => {
  test.skip(process.platform !== "linux", "relative paths use the foreground directory from /proc");
  const folder = join(installation.home, "画像");
  await mkdir(folder);
  await mkdir(join(installation.home, "work"));
  const examples = [
    { name: "画面_unicode.png", printed: "../画像/画面_unicode.png", click: "_unicode.png" },
    { name: "二枚目 double.png", printed: `"${folder}/二枚目 double.png"`, click: "double.png" },
    { name: "三枚目 single.png", printed: `'${folder}/三枚目 single.png'`, click: "single.png" },
    { name: "四枚目 escaped.png", printed: `${folder}/四枚目\\ escaped.png`, click: "escaped.png" },
    { name: "五枚目_home.png", printed: "$HOME/画像/五枚目_home.png", click: "_home.png" },
    { name: "六枚目_braces.png", printed: "${HOME}/画像/六枚目_braces.png", click: "_braces.png" },
    { name: "七枚目 uri.png", printed: pathToFileURL(join(folder, "七枚目 uri.png")).href, click: "uri.png" },
  ];
  for (const example of examples) await writeFile(join(folder, example.name), samplePNG());
  // A script keeps command echo out of the image list. It prints the literal
  // notation, so the browser, not shell expansion, resolves home and escapes.
  const script = examples.map(({ printed }) => `printf '\\033[36m%s\\033[0m\\n' ${shellQuote(printed)}`).join("\n");
  await writeFile(join(installation.home, "print-paths.sh"), script);
  await openApplication(page, installation);
  await openLocalShell(page);
  await expect(page.getByRole("region", { name: /^Terminal for / })).toContainText(/[$#%>]/, { timeout: 20_000 });
  await terminalKeyboard(page).focus();
  await page.keyboard.type("cd ~/work && clear && sh ../print-paths.sh");
  await page.keyboard.press("Enter");

  for (const [index, example] of examples.entries()) {
    await previewPrintedPath(page, example.click);
    const preview = page.getByRole("dialog", { name: join(folder, example.name), exact: true });
    const image = preview.getByRole("img", { name: example.name, exact: true });
    await expect(image).toBeVisible();
    await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(48);
    await expect(preview).toContainText(`${index + 1} / ${examples.length}`);
    const next = examples[index + 1];
    if (next !== undefined) {
      await page.keyboard.press("ArrowRight");
      await expect(page.getByRole("dialog", { name: join(folder, next.name), exact: true }).getByRole("img")).toBeVisible();
      await page.keyboard.press("ArrowLeft");
      await expect(image).toBeVisible();
    }
    await preview.getByRole("button", { name: "Close" }).click();
    await expect(preview).toBeHidden();
  }
});

test("previews paths hard-wrapped by a real shell from every row and navigates without fragments", async ({ page, installation }) => {
  test.skip(process.platform !== "linux", "relative paths use the foreground directory from /proc");
  // Several short directory components exceed even a desktop terminal width
  // without exceeding the filesystem's per-component name limit.
  const examples = ["absolute", "home", "relative"].map((kind) => {
    const directory = Array<string>(5).fill(`${kind}-long-folder-for-terminal-preview`).join("/");
    const name = kind === "relative" ? "relative image.png" : `${kind}.png`;
    const path = `${directory}/${name}`;
    const printed = kind === "absolute" ? `${installation.home}/${path}` : kind === "home" ? `~/${path}` : `"${path}"`;
    return { directory, name, printed };
  });
  for (const { directory, name } of examples) {
    await mkdir(join(installation.home, directory), { recursive: true });
    await writeFile(join(installation.home, directory, name), samplePNG());
  }
  // Four spaces exercise program-defined indentation rather than Claude Code's two.
  const continuationIndent = "    ";
  const script = [
    "stty size > printed-size.txt",
    "columns=$(awk '{print $2}' printed-size.txt)",
    `printf '%s\\n' ${examples.map(({ printed }) => shellQuote(printed)).join(" ")} |`,
    `awk -v columns="$columns" '{`,
    '  remaining = $0',
    '  printf "\\033[36m"',
    '  while (length(remaining) > columns) {',
    '    printf "%s\\033[K\\r\\033[1B", substr(remaining, 1, columns)',
    `    remaining = "${continuationIndent}" substr(remaining, columns + 1)`,
    '  }',
    '  printf "%s\\033[0m\\r\\n", remaining',
    "}'",
    "printf 'paths-ready\\n'",
  ].join("\n");
  await writeFile(join(installation.home, "print-wrapped-paths.sh"), script);
  await openApplication(page, installation);
  await openLocalShell(page);
  const screen = page.getByRole("region", { name: /^Terminal for / });
  await expect(screen).toContainText(/[$#%>]/, { timeout: 20_000 });
  await terminalKeyboard(page).focus();
  await page.keyboard.type("cd ~ && clear && sh print-wrapped-paths.sh");
  await page.keyboard.press("Enter");
  await expect(screen).toContainText("paths-ready");
  const columns = Number((await readFile(join(installation.home, "printed-size.txt"), "utf8")).trim().split(/\s+/)[1]);

  // 折り返しの最後の行は、一時フォルダのパスの長さによっては1〜2文字になり、ほかの行の文字にも一致する。文字で探さず、
  // 上から何行目かで選ぶ。
  let row = 0;
  for (const [index, { directory, name, printed }] of examples.entries()) {
    const fragments = [printed.slice(0, columns)];
    for (let offset = columns; offset < printed.length; offset += columns - continuationIndent.length) {
      fragments.push(printed.slice(offset, offset + columns - continuationIndent.length));
    }
    expect(fragments.length).toBeGreaterThan(1);
    for (const fragment of fragments) {
      // The closing quote is intentionally outside the clickable path.
      const text = fragment.replace(/"$/u, "");
      await previewPathIn(page, drawnRowsIn(screen).nth(row).locator("span", { hasText: text }), text);
      row += 1;
      const preview = page.getByRole("dialog", { name: join(installation.home, directory, name), exact: true });
      const image = preview.getByRole("img", { name, exact: true });
      await expect(image).toBeVisible();
      await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(48);
      await expect(preview).toContainText(`${index + 1} / ${examples.length}`);
      if (index < examples.length - 1) {
        await page.keyboard.press("ArrowRight");
        await expect(page.getByRole("dialog", { name: join(installation.home, examples[index + 1]!.directory, examples[index + 1]!.name), exact: true }).getByRole("img")).toBeVisible();
        await page.keyboard.press("ArrowLeft");
        await expect(image).toBeVisible();
      }
      if (visualDirectory !== undefined && index === 0 && fragment === fragments[0]) {
        await page.screenshot({ path: join(visualDirectory, "terminal-hard-wrapped-path-preview.png") });
      }
      await preview.getByRole("button", { name: "Close" }).click();
      await expect(preview).toBeHidden();
    }
  }
});

// The preview's controls are signs; their names stay for screen readers and the tooltip.
function transformOf(locator: import("@playwright/test").Locator): Promise<string> {
  return locator.evaluate((element) => (element as HTMLElement).style.transform);
}

test("zooms an image with the zoom bar, the wheel and a double-click, and moves it by dragging", async ({ page, installation }) => {
  const imagePath = join(installation.home, "shot.png");
  test.skip(!imagePath.startsWith("/"), "terminal paths are detected only when they start with /");
  await writeFile(imagePath, samplePNG());
  await mockShellPrinting(page, `› [image] \x1b[36m${imagePath}\x1b[0m (1 KB)`);
  await openApplication(page, installation);
  await openSection(page, "Terminal");
  await previewPrintedPath(page, "shot.png");

  const preview = page.getByRole("dialog", { name: imagePath });
  const image = preview.getByRole("img", { name: "shot.png" });
  await expect(image).toBeVisible();
  for (const name of ["Download", "Close"]) {
    await expect(preview.getByRole("button", { name, exact: true })).toHaveAttribute("title", name);
    await expect(preview.getByRole("button", { name, exact: true })).not.toHaveText(name);
  }

  const zoom = preview.getByRole("group", { name: "Zoom" });
  await expect(zoom.getByRole("button", { name: "Zoom out" })).toBeDisabled();
  for (let press = 0; press < 4; press += 1) await zoom.getByRole("button", { name: "Zoom in" }).click();
  await expect(zoom.getByRole("button", { name: /^Fit to the preview/ })).toHaveText("200%");
  expect(await transformOf(image)).toContain("scale(2)");

  // A drag moves the zoomed image; the edge stops it.
  const box = (await image.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 2000, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  const moved = await transformOf(image);
  expect(moved).not.toContain("translate(0px, 0px)");

  await zoom.getByRole("button", { name: /^Fit to the preview/ }).click();
  expect(await transformOf(image)).toBe("translate(0px, 0px) scale(1)");

  // The wheel zooms around the pointer, and a double-click goes back to the fitted size.
  const fitted = (await image.boundingBox())!;
  await page.mouse.move(fitted.x + fitted.width / 2, fitted.y + fitted.height / 2);
  await page.mouse.wheel(0, -300);
  await expect.poll(() => transformOf(image)).not.toContain("scale(1)");
  await image.dblclick();
  expect(await transformOf(image)).toBe("translate(0px, 0px) scale(1)");
  await image.dblclick();
  await expect.poll(() => transformOf(image)).toContain("scale(2)");
});

// A short WebM made by the browser itself, so the test needs no video file in the repository.
async function recordedWebM(page: Page): Promise<Buffer> {
  // page.evaluate の関数はブラウザの中で動き、このファイルの定数を見ない。フレームの長さは引数で渡す。
  const base64 = await page.evaluate(async (frameMs) => {
    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = 90;
    const context = canvas.getContext("2d")!;
    const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: "video/webm" });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (event) => chunks.push(event.data);
    const stopped = new Promise((resolve) => { recorder.onstop = resolve; });
    recorder.start();
    for (let frame = 0; frame < 15; frame += 1) {
      context.fillStyle = frame % 2 === 0 ? "#d03030" : "#3060d0";
      context.fillRect(0, 0, 160, 90);
      await new Promise((resolve) => setTimeout(resolve, frameMs));
    }
    recorder.stop();
    await stopped;
    const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
    let text = "";
    for (const byte of bytes) text += String.fromCharCode(byte);
    return btoa(text);
  }, recordedFrameMs);
  return Buffer.from(base64, "base64");
}

test("zooms a video by showing part of its frame, keeping the player's own controls", async ({ page, installation }) => {
  const clipPath = join(installation.home, "clip.webm");
  test.skip(!clipPath.startsWith("/"), "terminal paths are detected only when they start with /");
  await writeFile(clipPath, await recordedWebM(page));
  await mockShellPrinting(page, `Rendered \x1b[36m${clipPath}\x1b[0m`);
  await openApplication(page, installation);
  await openSection(page, "Terminal");
  await previewPrintedPath(page, "clip.webm");

  const preview = page.getByRole("dialog", { name: clipPath });
  const video = preview.locator("video");
  await expect(video).toBeVisible();
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.videoWidth)).toBe(160);
  // The dialog grows in as it opens; the video's place is measured once that is over.
  await preview.evaluate((element) => Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)));
  const fittedBox = (await video.boundingBox())!;

  const zoom = preview.getByRole("group", { name: "Zoom" });
  for (let press = 0; press < 4; press += 1) await zoom.getByRole("button", { name: "Zoom in" }).click();
  await expect(zoom.getByRole("button", { name: /^Fit to the preview/ })).toHaveText("200%");
  const viewBox = await video.evaluate((element) => getComputedStyle(element).getPropertyValue("object-view-box"));
  // The middle half of the frame, which the browser writes as one value.
  expect(viewBox).toBe("inset(25%)");
  // The video keeps its place and size, and with them the browser's controls.
  const zoomedBox = (await video.boundingBox())!;
  for (const side of ["x", "y", "width", "height"] as const) expect(Math.abs(zoomedBox[side] - fittedBox[side])).toBeLessThanOrEqual(1);
  expect(await video.evaluate((element: HTMLVideoElement) => element.controls)).toBe(true);

  await zoom.getByRole("button", { name: /^Fit to the preview/ }).click();
  expect(await video.evaluate((element) => getComputedStyle(element).getPropertyValue("object-view-box"))).toBe("none");
});
