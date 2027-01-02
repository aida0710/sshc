import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import type { TerminalSession } from "../api/terminalSessions";
import { LanguageProvider } from "../i18n/context";
import { snippetsApi } from "../snippets/api";
import { fakeAndroidBridge } from "../android/fakeAndroidBridge";
import { en } from "../i18n/messages";
import { interpolate } from "../i18n/interpolate";
import { sessionNumbers } from "../terminal/sessionNumbers";
import { SessionNumbersContext } from "../terminal/sessionNumbersContext";
import { CommandPalette, type PaletteCommand } from "./CommandPalette";
import { paletteSettingsItems } from "./paletteSettingsItems";
import { paletteSettingsPages } from "./paletteSettingsPages";

vi.mock("../snippets/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../snippets/api")>();
  return { ...actual, snippetsApi: { ...actual.snippetsApi, library: vi.fn() } };
});

const labels = {
  Home: "section.home",
  Menu: "section.menu",
  Connections: "section.connections",
  Terminal: "section.terminal",
  Files: "section.files",
  Snippets: "section.snippets",
  Config: "section.config",
  Keys: "section.keys",
  "Known Hosts": "section.knownHosts",
  "Remote Keys": "section.remoteKeys",
  Diagnostics: "section.diagnostics",
  Passwords: "section.passwords",
  "Key Passphrases": "section.keyPassphrases",
  OTP: "section.otp",
  Settings: "section.settings",
  Sync: "section.sync",
  VPN: "section.vpn",
  History: "section.history",
  License: "section.license",
  About: "section.about",
} as const;

function paletteProps(overrides: Partial<ComponentProps<typeof CommandPalette>> = {}): ComponentProps<typeof CommandPalette> {
  return {
    open: true,
    hosts: [
      { identity: { path: "conf.d/lab.conf", alias: "r100" }, file: { path: "conf.d/lab.conf", absolute: "/home/tester/.ssh/conf.d/lab.conf" }, line: 1, patterns: ["r100"], editable: true },
      { identity: { path: "config", alias: "nas" }, file: { path: "config", absolute: "/home/tester/.ssh/config" }, line: 1, patterns: ["nas"], editable: true },
    ],
    files: [{ file: { path: "config", absolute: "/home/tester/.ssh/config" }, editable: true, loads: 1 }],
    sessions: [],
    unreadBySession: new Set(),
    sectionLabels: labels,
    onClose: vi.fn(),
    onConnect: vi.fn(),
    onOpenHostSettings: vi.fn(),
    onOpenFile: vi.fn(),
    onNavigate: vi.fn(),
    onOpenSnippet: vi.fn(),
    onOpenSession: vi.fn(),
    ...overrides,
  };
}

function renderPalette(overrides: Partial<ComponentProps<typeof CommandPalette>> = {}) {
  const props = paletteProps(overrides);
  render(<LanguageProvider><CommandPalette {...props} /></LanguageProvider>);
  return props;
}

beforeEach(() => {
  vi.mocked(snippetsApi.library).mockResolvedValue({
    snippets: [{
      id: "update",
      name: "Update packages",
      description: "",
      command: "sudo apt update",
      variables: [],
      createdAt: "2026-08-27T00:00:00Z",
      updatedAt: "2026-08-27T00:00:00Z",
    }],
    startup: [],
  });
});

describe("CommandPalette", () => {
  describe("the row under a pointer that rests over the list", () => {
    const options = () => screen.getAllByRole("option");
    const chosen = () => options().findIndex((option) => option.getAttribute("aria-selected") === "true");

    it("is not chosen when the list changes under the pointer, so Enter runs the first result", async () => {
      renderPalette();
      await screen.findByRole("option", { name: /r100/ });
      fireEvent.mouseMove(options()[2]!, { clientX: 300, clientY: 200 });
      fireEvent.change(screen.getByRole("searchbox"), { target: { value: "s" } });
      expect(chosen()).toBe(0);

      // 一覧が替わると、動いていないポインターの下に来た行へ、ブラウザが同じ位置のまま知らせる。
      fireEvent.mouseEnter(options()[1]!, { clientX: 300, clientY: 200 });
      fireEvent.mouseMove(options()[1]!, { clientX: 300, clientY: 200 });
      expect(chosen()).toBe(0);
    });

    it("is chosen once the pointer moves", async () => {
      renderPalette();
      await screen.findByRole("option", { name: /r100/ });
      fireEvent.mouseMove(options()[2]!, { clientX: 300, clientY: 200 });
      expect(chosen()).toBe(2);
      fireEvent.mouseMove(options()[1]!, { clientX: 300, clientY: 160 });
      expect(chosen()).toBe(1);
    });
  });

  describe("開いているあいだに一覧の項目が増えたり減ったりしたとき", () => {
    const command = (id: string, label: string) => ({ id, label, detail: "", search: label, run: vi.fn() });
    const notice = command("focus-notice", "Go to the notice");
    const shell = command("open-shell", "Open a local shell");
    const lock = command("lock-vault", "Lock the vault");
    const chosenNames = () => screen.getAllByRole("option", { selected: true }).map((option) => option.textContent);

    function openPalette(commands: PaletteCommand[]) {
      const props = paletteProps({ commands, hosts: [], files: [] });
      const palette = (shown: PaletteCommand[]) => <LanguageProvider><CommandPalette {...props} commands={shown} /></LanguageProvider>;
      const { rerender } = render(palette(commands));
      return { showCommands: (shown: PaletteCommand[]) => rerender(palette(shown)) };
    }

    beforeEach(() => {
      for (const { run } of [notice, shell, lock]) run.mockClear();
    });

    it.each([
      { change: "先頭に増えると", before: [shell, lock], after: [notice, shell, lock], presses: "{ArrowDown}", kept: lock },
      { change: "先頭から減ると", before: [notice, shell, lock], after: [shell, lock], presses: "{ArrowDown}", kept: shell },
      { change: "まだ選び直していないうちに先頭に増えると", before: [shell, lock], after: [notice, shell, lock], presses: "", kept: shell },
    ])("$change、選んでいた項目を選んだままにし、Enterでその項目を実行する", async ({ before, after, presses, kept }) => {
      const user = userEvent.setup();
      const { showCommands } = openPalette(before);
      const input = screen.getByRole("searchbox");
      input.focus();
      if (presses !== "") await user.keyboard(presses);

      showCommands(after);

      expect(chosenNames()).toEqual([expect.stringContaining(kept.label)]);
      expect(document.getElementById(input.getAttribute("aria-activedescendant") ?? "")).toHaveTextContent(kept.label);
      await user.keyboard("{Enter}");
      expect(kept.run).toHaveBeenCalledOnce();
    });

    it("選んでいた項目が無くなると、何も選ばず、矢印で選び直すまでEnterで何も実行しない", async () => {
      const user = userEvent.setup();
      const { showCommands } = openPalette([notice, shell, lock]);
      screen.getByRole("searchbox").focus();
      expect(chosenNames()).toEqual([expect.stringContaining(notice.label)]);

      showCommands([shell, lock]);

      expect(screen.queryAllByRole("option", { selected: true })).toEqual([]);
      expect(screen.getByRole("searchbox")).not.toHaveAttribute("aria-activedescendant");
      await user.keyboard("{Enter}");
      expect(shell.run).not.toHaveBeenCalled();
      expect(lock.run).not.toHaveBeenCalled();
    });

    it.each([
      { arrow: "{ArrowDown}", end: "先頭", chosen: shell },
      { arrow: "{ArrowUp}", end: "末尾の画面の名前", chosen: undefined },
    ])("選んでいた項目が無くなったあと、$arrow を押すと$endを選ぶ", async ({ arrow, chosen }) => {
      const user = userEvent.setup();
      const { showCommands } = openPalette([notice, shell, lock]);
      screen.getByRole("searchbox").focus();
      showCommands([shell, lock]);

      await user.keyboard(arrow);

      const expected = chosen === undefined ? screen.getAllByRole("option").at(-1)?.textContent : expect.stringContaining(chosen.label);
      expect(chosenNames()).toEqual([expected]);
    });

    it("同じ接続先が2回並んでも、矢印で1つずつ進む", async () => {
      const user = userEvent.setup();
      const host = paletteProps().hosts[0]!;
      renderPalette({ commands: [notice], hosts: [host, host], files: [] });
      screen.getByRole("searchbox").focus();

      await user.keyboard("{ArrowDown}{ArrowDown}");

      expect(screen.getAllByRole("option").findIndex((option) => option.getAttribute("aria-selected") === "true")).toBe(2);
    });

    it("選んでいた項目が無くなっても、打ち直すと先頭を選ぶ", async () => {
      const user = userEvent.setup();
      const { showCommands } = openPalette([notice, shell, lock]);
      showCommands([shell, lock]);

      await user.type(screen.getByRole("searchbox"), "vault");

      expect(chosenNames()).toEqual([expect.stringContaining(lock.label)]);
    });
  });

  it("names the keys to press on a screen with a keyboard", () => {
    renderPalette();
    expect(screen.getByText("Esc")).toBeInTheDocument();
    expect(screen.getByText(/↑↓/)).toBeInTheDocument();
  });

  it("names no keys on a phone, and has a button to close instead", async () => {
    vi.stubGlobal("matchMedia", vi.fn((query: string) => ({ matches: true, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    try {
      const onClose = vi.fn();
      renderPalette({ onClose });
      expect(screen.queryByText("Esc")).not.toBeInTheDocument();
      expect(screen.queryByText(/↑↓/)).not.toBeInTheDocument();
      expect(screen.getByText("Type user@host to connect")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Close search" }));
      expect(onClose).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("leads with the commands and connections until something is typed, and then finds the later commands among the commands", async () => {
    const user = userEvent.setup();
    renderPalette({
      commands: [{ id: "lead", label: "Lead action", detail: "", search: "", run: vi.fn() }],
      laterCommands: [{ id: "later", label: "Later nas action", detail: "", search: "", run: vi.fn() }],
    });

    const shown = () => screen.getAllByRole("option").map((option) => option.textContent ?? "");
    expect(shown()[0]).toContain("Lead action");
    expect(shown().at(-1)).toContain("Later nas action");
    expect(shown().findIndex((text) => text.includes("Connect to nas"))).toBeLessThan(shown().length - 1);

    await user.type(screen.getByRole("searchbox"), "nas");
    // An action comes before a connection whose name holds the same word.
    expect(shown()[0]).toContain("Later nas action");
    expect(shown()[1]).toContain("Connect to nas");
  });

  it("shows the first key assigned to a command beside it, all of them in its title, and no second line without details", () => {
    renderPalette({ laterCommands: [{ id: "paste", label: "Paste", detail: "", search: "", keys: ["Ctrl+Shift+ArrowUp", "Meta+ArrowUp"], run: vi.fn() }] });

    const option = screen.getByRole("option", { name: /Paste/ });
    const key = option.querySelector("kbd");
    expect(key).toHaveTextContent("Ctrl+Shift+↑");
    expect(key).toHaveAttribute("title", "Ctrl+Shift+↑ / Win+↑");
    expect(option.querySelectorAll("span")).toHaveLength(2);
  });

  it("lists a command of the kind setting among the settings", async () => {
    const user = userEvent.setup();
    renderPalette({ laterCommands: [{ id: "theme", kind: "setting", label: "Theme: Dark", detail: "", search: "appearance", run: vi.fn() }] });

    await user.type(screen.getByRole("searchbox"), "appearance");
    expect(screen.getByRole("option", { name: /Theme: Dark/ })).toHaveTextContent("Setting");
  });

  const englishT = (key: keyof typeof en, values?: Record<string, string | number>) => interpolate(en[key], values);

  // 画面の名前はどの言語でも英語のままなので、日本語の言い方でも見つからないと、日本語で打つ人は画面へ行けない。
  it.each([
    ["秘密鍵", "Keys", "Keys"],
    ["ホスト鍵", "Known Hosts", "Known Hosts"],
    ["スニペット", "Snippets", "Snippets"],
    ["履歴", "History", "History"],
    ["プリセット", "Settings", "Settings"],
  ])("%s と打つと、%s の画面が見つかる", async (typed, name, section) => {
    const user = userEvent.setup();
    const props = renderPalette();

    await user.type(screen.getByRole("searchbox"), typed);
    await user.click(screen.getByRole("option", { name: new RegExp(name) }));

    expect(props.onNavigate).toHaveBeenCalledWith(section);
  });

  describe("設定のページ", () => {
    it.each([
      ["ショートカット", "Keyboard shortcuts", "Shortcuts"],
      ["shortcut", "Keyboard shortcuts", "Shortcuts"],
      ["キーバー", "Key bar", "KeyBar"],
      ["通知", "Notifications", "Notifications"],
    ])("%s と打つと、%s が先頭に出て、選ぶとそのページを開く", async (typed, name, page) => {
      const user = userEvent.setup();
      const openSettingsPage = vi.fn();
      renderPalette({ laterCommands: [
        ...paletteSettingsPages({ t: englishT, openSettingsPage }),
        ...paletteSettingsItems({ t: englishT, openSettingsItem: vi.fn() }),
      ] });

      await user.type(screen.getByRole("searchbox"), typed);
      const option = screen.getAllByRole("option")[0]!;
      expect(option).toHaveTextContent(name);

      await user.click(option);
      expect(openSettingsPage).toHaveBeenCalledWith(page);
    });

    it("何も打たないうちは並べない", () => {
      renderPalette({ laterCommands: paletteSettingsPages({ t: englishT, openSettingsPage: vi.fn() }) });

      expect(screen.queryByRole("option", { name: /Keyboard shortcuts/ })).toBeNull();
    });
  });

  describe("設定の1項目", () => {

    it.each(["zoom", "大きく"])("名前に無い語（%s）でも見つかり、選ぶとその項目を開く", async (typed) => {
      const user = userEvent.setup();
      const openSettingsItem = vi.fn();
      renderPalette({ laterCommands: paletteSettingsItems({ t: englishT, openSettingsItem }) });

      await user.type(screen.getByRole("searchbox"), typed);
      const option = screen.getAllByRole("option")[0]!;
      expect(option).toHaveTextContent("Font size");
      expect(option).toHaveTextContent("Terminal › Display");

      await user.click(option);
      expect(openSettingsItem).toHaveBeenCalledWith(expect.objectContaining({ id: "font-size", page: "Terminal" }));
    });

    it("画面の言語でない名前でも見つかる", async () => {
      const user = userEvent.setup();
      renderPalette({ laterCommands: paletteSettingsItems({ t: englishT, openSettingsItem: vi.fn() }) });

      await user.type(screen.getByRole("searchbox"), "フォントサイズ");

      expect(screen.getAllByRole("option")[0]).toHaveTextContent("Font size");
    });

    it("何も打たないうちは並べない", () => {
      renderPalette({ laterCommands: paletteSettingsItems({ t: englishT, openSettingsItem: vi.fn() }) });

      expect(screen.queryByRole("option", { name: /Font size/ })).toBeNull();
    });
  });

  it("runs an action as well as navigating, and closes once it has", async () => {
    const user = userEvent.setup();
    const run = vi.fn();
    const props = renderPalette({
      commands: [{
        id: "new-connection",
        label: "Create a connection",
        detail: "Open the new connection form",
        search: "new connection create host add",
        run,
      }],
    });

    const search = screen.getByRole("searchbox", { name: "Search sessions, hosts, files, snippets and settings" });
    await user.type(search, "create a conn");
    const option = screen.getByRole("option", { name: /Create a connection/ });
    expect(option).toHaveTextContent("Action");

    await user.click(option);
    expect(run).toHaveBeenCalledOnce();
    expect(props.onClose).toHaveBeenCalled();
  });


  it("names a file by ~/.ssh in the Android app", async () => {
    vi.stubGlobal("sshcAndroid", fakeAndroidBridge());
    renderPalette();
    await userEvent.setup().type(screen.getByRole("searchbox"), "config");
    expect(await screen.findByText("~/.ssh/config")).toBeInTheDocument();
    expect(screen.queryByText("/home/tester/.ssh/config")).toBeNull();
    vi.unstubAllGlobals();
  });

  it("searches hosts, files, snippets and settings without persisting the query", async () => {
    const user = userEvent.setup();
    renderPalette();

    const search = screen.getByRole("searchbox", { name: "Search sessions, hosts, files, snippets and settings" });
    expect(screen.getByRole("option", { name: /Connect to r100/ })).toBeInTheDocument();

    await user.type(search, "apt update");
    await waitFor(() => expect(screen.getByRole("option", { name: /Update packages/ })).toBeInTheDocument());
    expect(screen.queryByRole("option", { name: /Connect to r100/ })).toBeNull();
    expect(window.localStorage).toHaveLength(0);
  });

  describe("接続先のアドレスを入力したとき", () => {
    const savedConnection = (alias: string, address: { hostName: string; port: string }) => ({
      ...paletteProps().hosts[0]!, identity: { path: "conf.d/lab.conf", alias }, patterns: [alias], user: "ops", ...address,
    });
    const pelican = savedConnection("pelican", { hostName: "birds.example.com", port: "2222" });
    const dunlin = savedConnection("dunlin", { hostName: "2001:db8::1", port: "22" });
    const foundConnections = () => screen.queryAllByRole("option", { name: /Connect to/ }).map((option) => option.textContent);

    it.each([
      { typed: "birds.example.com", found: "pelican" },
      { typed: "BIRDS", found: "pelican" },
      { typed: "2222", found: "pelican" },
      { typed: "birds 2222", found: "pelican" },
      { typed: "ops@birds.example.com:2222", found: "pelican" },
      { typed: "2001:db8::1", found: "dunlin" },
    ])("$typed で、そのアドレスの接続先だけが見つかる", ({ typed, found }) => {
      renderPalette({ hosts: [pelican, dunlin] });

      fireEvent.change(screen.getByRole("searchbox"), { target: { value: typed } });

      expect(foundConnections()).toEqual([expect.stringContaining(`Connect to ${found}`)]);
    });

    it("アドレスに書かない既定のポートでは見つからない", () => {
      renderPalette({ hosts: [dunlin] });

      fireEvent.change(screen.getByRole("searchbox"), { target: { value: "22" } });

      expect(foundConnections()).toEqual([]);
    });

    describe("ユーザー名と同じ名前のスニペットがあるとき", () => {
      const deploySnippet = {
        id: "deploy", name: "deploy", description: "", command: "make release", variables: [],
        createdAt: "2026-08-27T00:00:00Z", updatedAt: "2026-08-27T00:00:00Z",
      };
      const deployedBy = (alias: string) => ({ ...savedConnection(alias, { hostName: `${alias}.example.com`, port: "22" }), user: "deploy" });

      beforeEach(() => {
        vi.mocked(snippetsApi.library).mockResolvedValue({ snippets: [deploySnippet], startup: [] });
      });

      it("Enterで、接続せずにスニペットを開く", async () => {
        const user = userEvent.setup();
        const { onConnect, onOpenSnippet } = renderPalette({ hosts: [deployedBy("pelican"), deployedBy("dunlin")] });
        // スニペットの一覧が届く前に打つと、先に見つかった接続先が選ばれたままになる。
        await screen.findByText("deploy");

        await user.type(screen.getByRole("searchbox"), "deploy{Enter}");

        expect(onOpenSnippet).toHaveBeenCalledExactlyOnceWith(deploySnippet);
        expect(onConnect).not.toHaveBeenCalled();
      });

      it("見つかった接続先が表示の上限より多くても、スニペットを表示する", async () => {
        const moreThanShown = 120;
        renderPalette({ hosts: Array.from({ length: moreThanShown }, (_, index) => deployedBy(`pelican-${index}`)) });

        fireEvent.change(screen.getByRole("searchbox"), { target: { value: "deploy" } });

        expect(await screen.findByText("deploy")).toBeInTheDocument();
      });
    });
  });

  describe("接続先の2行目", () => {
    const connection = ({ alias, path, line = 1 }: { alias: string; path: string; line?: number }) => ({
      identity: { path, alias }, file: { path, absolute: `/home/tester/.ssh/${path}` }, line, patterns: [alias], editable: true,
      hostName: "birds.example.com", user: "ops", port: "2222",
    });
    // secondLines は、接続先の行の、種類と「Connect to …」の後ろに出している文である。
    const secondLines = () => screen.getAllByRole("option", { name: /Connect to/ }).map((option) => option.lastElementChild?.textContent);

    it.each([
      { address: { port: "2222" }, shown: "ops@birds.example.com:2222" },
      { address: { port: "22" }, shown: "ops@birds.example.com" },
      { address: { user: "", port: "22" }, shown: "birds.example.com" },
    ])("$address の接続先には、アドレスの $shown を表示する", ({ address, shown }) => {
      renderPalette({ hosts: [{ ...connection({ alias: "pelican", path: "conf.d/birds.conf" }), ...address }] });

      expect(secondLines()).toEqual([shown]);
    });

    it("アドレスが分からない接続先には、設定ファイルのパスを表示する", () => {
      renderPalette({ hosts: [{ ...connection({ alias: "pelican", path: "conf.d/birds.conf" }), hostName: "" }] });

      expect(secondLines()).toEqual(["conf.d/birds.conf"]);
    });

    it("同じ接続名が2つのファイルにあるときは、アドレスの後ろに、書いてあるファイルと行を表示する", () => {
      renderPalette({ hosts: [
        connection({ alias: "pelican", path: "conf.d/birds.conf", line: 4 }),
        connection({ alias: "dunlin", path: "conf.d/birds.conf", line: 9 }),
        connection({ alias: "pelican", path: "config", line: 12 }),
      ] });

      expect(secondLines()).toEqual([
        "ops@birds.example.com:2222 · conf.d/birds.conf:4",
        "ops@birds.example.com:2222",
        "ops@birds.example.com:2222 · config:12",
      ]);
    });

    it("設定ファイルのパスは、表示していなくても、入力すると接続先が見つかる", () => {
      renderPalette({ hosts: [connection({ alias: "pelican", path: "conf.d/birds.conf" }), connection({ alias: "dunlin", path: "config" })] });

      fireEvent.change(screen.getByRole("searchbox"), { target: { value: "conf.d/birds" } });

      expect(screen.getAllByRole("option", { name: /Connect to/ }).map((option) => option.textContent)).toEqual([expect.stringContaining("Connect to pelican")]);
    });
  });

  it("opens the selected result with the keyboard and closes", async () => {
    const user = userEvent.setup();
    const onConnect = vi.fn();
    const onClose = vi.fn();
    renderPalette({ onConnect, onClose });

    const search = screen.getByRole("searchbox", { name: "Search sessions, hosts, files, snippets and settings" });
    await user.type(search, "r100{Enter}");

    expect(onClose).toHaveBeenCalledOnce();
    expect(onConnect).toHaveBeenCalledWith("r100");
  });

  describe.each([
    { isComposing: true },
    { isComposing: false, keyCode: 229 },
  ])("while the IME reports %j", (composition) => {
    it("leaves selection and execution to the IME until composition ends", async () => {
      const props = renderPalette();
      const search = screen.getByRole("searchbox");
      await waitFor(() => expect(search).toHaveFocus());
      const selected = search.getAttribute("aria-activedescendant");
      for (const key of ["ArrowDown", "ArrowUp", "Enter"]) {
        expect(fireEvent.keyDown(search, { key, ...composition })).toBe(true);
      }
      expect(search).toHaveAttribute("aria-activedescendant", selected);
      expect(props.onClose).not.toHaveBeenCalled();
      expect(props.onConnect).not.toHaveBeenCalled();

      await userEvent.keyboard("{Enter}");
      expect(props.onConnect).toHaveBeenCalledExactlyOnceWith("r100");
      expect(props.onClose).toHaveBeenCalledOnce();
    });

    it("keeps the palette open on composition Escape and closes on the next Escape", async () => {
      const props = renderPalette();
      const search = screen.getByRole("searchbox");
      await waitFor(() => expect(search).toHaveFocus());
      expect(fireEvent.keyDown(search, { key: "Escape", ...composition })).toBe(true);
      expect(props.onClose).not.toHaveBeenCalled();
      expect(search).toHaveFocus();

      await userEvent.keyboard("{Escape}");
      expect(props.onClose).toHaveBeenCalledOnce();
    });
  });

  it("closes when the backdrop is clicked", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderPalette({ onClose });

    await user.click(document.body);

    expect(onClose).toHaveBeenCalledOnce();
  });

  it("opens host settings from the trailing action without connecting", async () => {
    const user = userEvent.setup();
    const onConnect = vi.fn();
    const onOpenHostSettings = vi.fn();
    const onClose = vi.fn();
    renderPalette({ onConnect, onOpenHostSettings, onClose });

    const settings = screen.getByRole("button", { name: "Open connection settings for r100" });
    // 設定を開くだけのボタンなので、操作の一覧を出す「…」ではなく歯車で見せる。
    expect(settings.querySelector("[data-icon]")).toHaveAttribute("data-icon", "settings");
    await user.click(settings);

    expect(onClose).toHaveBeenCalledOnce();
    expect(onOpenHostSettings).toHaveBeenCalledWith({ path: "conf.d/lab.conf", alias: "r100" });
    expect(onConnect).not.toHaveBeenCalled();
  });

  it("lists hosts to connect before sessions that are already open", () => {
    renderPalette({
      sessions: [
        { id: "first", kind: "ssh", workspaceId: "default", alias: "r100", title: "r100", startedAt: "2026-08-29T00:00:00Z", state: "connected", problem: "" },
      ],
    });

    const labels = screen.getAllByRole("option").map((option) => option.textContent ?? "");
    const host = labels.findIndex((label) => label.includes("Connect to r100"));
    const session = labels.findIndex((label) => label.includes("connected · r100"));
    expect(host).toBeGreaterThanOrEqual(0);
    expect(session).toBeGreaterThan(host);
  });

  it("says each open session's state the way its sidebar row does", () => {
    renderPalette({
      sessions: [
        { id: "back", kind: "ssh", workspaceId: "default", alias: "r100", title: "r100", startedAt: "2026-08-29T00:00:00Z", state: "reconnecting", problem: "", reconnect: { attempt: 2, limit: 5, retryAt: "2026-08-29T00:01:00Z", problem: "" } },
        { id: "starting", kind: "ssh", workspaceId: "default", alias: "mirage", title: "mirage", startedAt: "2026-08-29T00:00:00Z", state: "connecting", problem: "" },
        { id: "refused", kind: "ssh", workspaceId: "default", alias: "pelican", title: "pelican", startedAt: "2026-08-29T00:00:00Z", state: "connecting", problem: "connect_refused" },
      ],
    });

    const detailOf = (title: string) =>
      screen.getAllByRole("option").find((option) => option.textContent?.startsWith(`Session${title}`) === true)?.textContent;
    expect(detailOf("r100")).toContain("reconnecting 2/5 · ");
    expect(detailOf("mirage")).toContain("connecting · ");
    expect(detailOf("pelican")).toContain("Connection refused · ");
  });

  it("接続を待つセッションの行は、名前をくり返さずに接続の段階を言う", () => {
    renderPalette({
      sessions: [{
        id: "waiting", kind: "ssh", workspaceId: "default", alias: "mirage", title: "mirage", startedAt: "2026-08-01T00:00:00Z", state: "connecting", problem: "",
        presentation: { displayTitle: "mirage", titleSource: "connection", titlePinned: false },
        progress: { phase: "host_key", alias: "mirage", hostName: "192.0.2.10", user: "ops", hop: 1, hops: 1 },
      }],
    });
    expect(screen.getByText("checking the host key · mirage")).toBeVisible();
  });

  it("同じ名前のセッションは番号を付けて並べ、番号まで打つとそのセッションを開く", async () => {
    const shellAtHome = (id: string, startedAt: string): TerminalSession => ({
      id, kind: "shell", workspaceId: "default", title: "bash", startedAt, state: "connected", problem: "",
      presentation: { displayTitle: "bash ~", titleSource: "program", titlePinned: false, program: "bash", directory: "~" },
    });
    const sessions = [shellAtHome("first", "2027-01-02T09:00:00Z"), shellAtHome("second", "2027-01-02T09:01:00Z")];
    const props = paletteProps({ sessions });
    render(
      <LanguageProvider>
        <SessionNumbersContext.Provider value={sessionNumbers([{ runTarget: null, sessions }])}><CommandPalette {...props} /></SessionNumbersContext.Provider>
      </LanguageProvider>,
    );

    await userEvent.type(screen.getByRole("searchbox"), "bash ~");
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      expect.stringMatching(/^Sessionbash ~connected/), expect.stringMatching(/^Sessionbash ~ 2connected/),
    ]);

    await userEvent.type(screen.getByRole("searchbox"), " 2{Enter}");
    expect(props.onOpenSession).toHaveBeenCalledWith("second");
  });

  it("jumps to a live session and filters unread notifications without changing its order", async () => {
    const user = userEvent.setup();
    const onOpenSession = vi.fn();
    renderPalette({
      sessions: [
        { id: "first", kind: "ssh", workspaceId: "default", alias: "orchid", title: "First", startedAt: "2026-08-29T00:00:00Z", state: "connected", problem: "" },
        { id: "second", kind: "ssh", workspaceId: "default", alias: "tokyo", title: "Fix login", startedAt: "2026-08-29T00:01:00Z", state: "connected", problem: "", notificationVersion: 1, lastNotification: { title: "", body: "waiting for input", occurredAt: "2026-08-29T00:02:00Z" } },
      ],
      unreadBySession: new Set(["second"]),
      onOpenSession,
    });

    const sessions = screen.getAllByRole("option").filter((option) => /connected · /.test(option.textContent ?? ""));
    expect(sessions[0]).toHaveTextContent("First");
    expect(sessions[1]).toHaveTextContent("Fix login");
    await user.type(screen.getByRole("searchbox"), "@unread{Enter}");

    expect(onOpenSession).toHaveBeenCalledWith("second");
  });


  it("does not let a phone's keyboard capitalise a user@host typed into the search", () => {
    renderPalette();
    expect(screen.getByRole("searchbox")).toHaveAttribute("autocapitalize", "off");
  });

  it("leads with connecting to a user@host typed into the search, and saving it first", async () => {
    const direct = { connect: vi.fn(), saveAndConnect: vi.fn(), aliasFor: () => "web" };
    const props = renderPalette({ direct });
    const input = screen.getByRole("searchbox", { name: "Search sessions, hosts, files, snippets and settings" });
    await userEvent.type(input, "deploy@web.example.com");

    const options = screen.getAllByRole("option");
    expect(options[0]).toHaveTextContent(/^.*Connect.*Not saved to the config files$/);
    expect(options[1]).toHaveTextContent("Save as a connection and connect");
    expect(options[1]).toHaveTextContent("Connection name: web");
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(direct.connect).toHaveBeenCalledOnce());
    expect(direct.connect).toHaveBeenCalledWith(expect.objectContaining({ user: "deploy", host: "web.example.com" }));
    expect(props.onClose).toHaveBeenCalled();
  });

  it("saves from the second row", async () => {
    const direct = { connect: vi.fn(), saveAndConnect: vi.fn(), aliasFor: () => "web" };
    renderPalette({ direct });
    await userEvent.type(screen.getByRole("searchbox", { name: "Search sessions, hosts, files, snippets and settings" }), "deploy@web.example.com");
    await userEvent.click(screen.getByRole("option", { name: /Save as a connection and connect/ }));
    await waitFor(() => expect(direct.saveAndConnect).toHaveBeenCalledOnce());
    expect(direct.connect).not.toHaveBeenCalled();
  });

  it("leaves a search that is no destination to the results", async () => {
    renderPalette({ direct: { connect: vi.fn(), saveAndConnect: vi.fn(), aliasFor: () => "web" } });
    await userEvent.type(screen.getByRole("searchbox", { name: "Search sessions, hosts, files, snippets and settings" }), "nas");
    expect(screen.queryByRole("option", { name: /Not saved to the config files/ })).toBeNull();
    expect(screen.getByRole("option", { name: /Connect to nas/ })).toBeVisible();
  });
});
