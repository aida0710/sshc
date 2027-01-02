import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiClient } from "../api/client";
import { LanguageProvider, ShownMachineWording, useTranslate, useLanguage } from "./context";
import { fakeAndroidBridge } from "../android/fakeAndroidBridge";
import { en, ja } from "./messages";
import { detectLocale } from "./locale";
import { localStorageKeys } from "../ui/browserStorageKeys";
import { refreshSettings, resetSettingsForTests, showRunTargetForTests, updateGlobalSettings } from "../settings/settingsStore";
import { fakeSettingsServer, settingsDocument } from "../testing/settingsServer";

afterEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

function Probe() {
  const t = useTranslate();
  const { locale, setLocale } = useLanguage();
  return (
    <>
      <p>{t("shell.starting")}</p>
      <p>{t("shell.active", { version: "0.1.0" })}</p>
      <p>{`locale:${locale}`}</p>
      <button type="button" onClick={() => setLocale("ja")}>
        to japanese
      </button>
    </>
  );
}

describe("the catalogue", () => {
  it("translates every English message", () => {
    const untranslated = Object.keys(en).filter((key) => {
      const source = en[key as keyof typeof en];
      const target = ja[key as keyof typeof en];
      return source === target;
    });
    expect(untranslated.sort()).toEqual(
      [
        "advanced.keywordPlaceholder",
        "appearance.heading",
        "conn.heading",
        "connection.vpnLabel",
        "desktop.closeAllHeading",
        "engineInfo.vault",
        "history.discard.moved",
        "history.pageTitle",
        "home.heading",
        "keyBar.backspace",
        "keyBar.heading",
        "keys.agentHeading",
        "keys.blockerOther",
        "keys.reference",
        "keys.relocateFilePair",
        "keys.relocateReference",
        "keys.unreadableEntry",
        "kh.heading",
        "menu.displaySettings",
        "menu.language",
        "menu.others",
        "palette.settingPlace",
        "runTarget.thisMachine",
        "section.about",
        "section.connections",
        "section.files",
        "section.history",
        "section.home",
        "section.keyPassphrases",
        "section.knownHosts",
        "section.license",
        "section.menu",
        "section.otp",
        "section.passwords",
        "section.settings",
        "section.snippets",
        "section.sync",
        "section.terminal",
        "section.vpn",
        "sessionActivity.heading",
        "settings.generalHeading",
        "settings.groupAllMachines",
        "settings.groupEngine",
        "settings.groupScreen",
        "settings.heading",
        "settings.machinesHeading",
        "settings.sessionsHeading",
        "settings.tabPreset",
        "settings.vaultHeading",
        "sftp.previewPosition",
        "sftp.settingsHeading",
        "shell.languageEnglish",
        "shell.languageJapanese",
        "shell.navVault",
        "shell.title",
        "shortcuts.heading",
        "snippets.heading",
        "splitView.heading",
        "sync.historyRelation.head",
        "terminal.browserNotificationsHeading",
        "terminal.fontSizeTipSize",
        "terminal.hoverCardPercent",
        "terminal.localhost",
        "terminal.notificationVolumeHint",
        "terminal.overview.cpu",
        "terminal.rowDetail",
        "terminal.settingsHeading",
        "tree.navLabel",
        "vpn.heading",
        "vpn.routeLabel",
        "workspace.heading",
      ].sort(),
    );
  });

  it("keeps placeholders aligned between English and Japanese", () => {
    const placeholders = (message: string) =>
      [...new Set([...message.matchAll(/\{(\w+)\}/g)].map((match) => match[1]))].sort();
    const mismatches = Object.keys(en).flatMap((key) => {
      const messageKey = key as keyof typeof en;
      const english = placeholders(en[messageKey]);
      const japanese = placeholders(ja[messageKey]);
      return JSON.stringify(english) === JSON.stringify(japanese)
        ? []
        : [{ key, english, japanese }];
    });

    expect(mismatches).toEqual([]);
  });

  it("keeps product names consistent in Japanese navigation and page titles", () => {
    expect({
      home: ja["section.home"],
      connections: ja["section.connections"],
      terminal: ja["section.terminal"],
      config: ja["section.config"],
      keys: ja["section.keys"],
      knownHosts: ja["section.knownHosts"],
      remoteKeys: ja["section.remoteKeys"],
      diagnostics: ja["section.diagnostics"],
      vault: ja["shell.navVault"],
      snippets: ja["section.snippets"],
      settings: ja["section.settings"],
      sync: ja["section.sync"],
      history: ja["section.history"],
    }).toEqual({
      home: "Home",
      connections: "Connections",
      terminal: "Terminal",
      config: "SSH Config",
      keys: "SSH Keys",
      knownHosts: "Known Hosts",
      remoteKeys: "Remote Keys",
      diagnostics: "Diagnostics",
      vault: "Vault",
      snippets: "Snippets",
      settings: "Settings",
      sync: "Sync",
      history: "History",
    });
  });

  it("leaves a placeholder alone when no value is given for it", () => {
    render(
      <LanguageProvider initial="en">
        <Probe />
      </LanguageProvider>,
    );

    expect(screen.getByText("Local session active · 0.1.0")).toBeInTheDocument();
  });
});

// MachineProbe は、画面が相手にしている sshcエンジンのマシンの名前が入る文を出す。
function MachineProbe() {
  const t = useTranslate();
  return (
    <>
      <p>{t("sync.push")}</p>
      <p>{t("sync.neverSynced")}</p>
      <p>{t("sync.conflictPermissions", { base: "0600", local: "0700", remote: "0644" })}</p>
    </>
  );
}

describe("the machine of the engine a screen works with", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is called the client while no remote session is chosen, and by the connection name while one is", () => {
    render(<LanguageProvider initial="ja"><MachineProbe /></LanguageProvider>);
    expect(screen.getByText("クライアントの設定を送信")).toBeInTheDocument();
    expect(screen.getByText("クライアントはまだ同期していません。")).toBeInTheDocument();

    act(() => showRunTargetForTests("bastion"));

    expect(screen.getByText("bastionの設定を送信")).toBeInTheDocument();
    expect(screen.getByText("bastionはまだ同期していません。")).toBeInTheDocument();
    expect(screen.getByText("権限：前回の同期は0600、bastionは0700、リモートは0644")).toBeInTheDocument();
  });

  it("starts an English sentence with a capital for the client, and leaves a connection name as it is", () => {
    render(<LanguageProvider initial="en"><MachineProbe /></LanguageProvider>);
    expect(screen.getByText("Push the client's settings")).toBeInTheDocument();
    expect(screen.getByText("The client has not synced yet.")).toBeInTheDocument();

    act(() => showRunTargetForTests("bastion"));

    expect(screen.getByText("Push bastion's settings")).toBeInTheDocument();
    expect(screen.getByText("bastion has not synced yet.")).toBeInTheDocument();
  });

  it("is called this device in the Android app while the phone's engine is shown, and by the connection name during a remote session", () => {
    vi.stubGlobal("sshcAndroid", fakeAndroidBridge());
    render(<LanguageProvider initial="ja"><MachineProbe /></LanguageProvider>);
    expect(screen.getByText("このデバイスの設定を送信")).toBeInTheDocument();

    act(() => showRunTargetForTests("bastion"));

    expect(screen.getByText("bastionの設定を送信")).toBeInTheDocument();
  });

  it("stays the client under a part that works with the client's engine while a remote session is chosen", () => {
    render(
      <LanguageProvider initial="ja">
        <ShownMachineWording runTarget={null}><MachineProbe /></ShownMachineWording>
      </LanguageProvider>,
    );

    act(() => showRunTargetForTests("bastion"));

    expect(screen.getByText("クライアントの設定を送信")).toBeInTheDocument();
  });

  it("is called the client where no LanguageProvider is above the part", () => {
    render(<MachineProbe />);

    expect(screen.getByText("Push the client's settings")).toBeInTheDocument();
  });

  it("puts in a connection name written with braces as it is", () => {
    render(<LanguageProvider initial="en"><MachineProbe /></LanguageProvider>);

    act(() => showRunTargetForTests("{local}"));

    expect(screen.getByText("Permissions: last sync 0600 · {local} 0700 · remote 0644")).toBeInTheDocument();
  });

  it("leaves no mark for the machine's name in any message read straight from the catalogue", () => {
    const marked = [...Object.entries(en), ...Object.entries(ja)].filter(([, text]) => /\{(?:shown|client)Machine\}/iu.test(text));

    expect(marked).toEqual([]);
  });
});

describe("the language switch", () => {
  it("changes the rendered language and remembers the choice", async () => {
    const user = userEvent.setup();
    render(
      <LanguageProvider initial="en">
        <Probe />
      </LanguageProvider>,
    );

    expect(screen.getByText("Starting secure local session…")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "to japanese" }));

    expect(screen.getByText(ja["shell.starting"])).toBeInTheDocument();
    expect(window.localStorage.getItem(localStorageKeys.locale)).toBe("ja");
  });

  it("tells the browser the language on screen from the first render on", async () => {
    const user = userEvent.setup();
    document.documentElement.lang = "fr";
    render(
      <LanguageProvider initial="en">
        <Probe />
      </LanguageProvider>,
    );
    expect(document.documentElement.lang).toBe("en");

    await user.click(screen.getByRole("button", { name: "to japanese" }));

    expect(document.documentElement.lang).toBe("ja");
  });

  it("writes nothing but the language, and nothing at all until it is changed", async () => {
    const user = userEvent.setup();
    render(
      <LanguageProvider initial="en">
        <Probe />
      </LanguageProvider>,
    );

    expect(window.localStorage.length).toBe(0);

    await user.click(screen.getByRole("button", { name: "to japanese" }));

    expect(Object.keys(window.localStorage)).toEqual([localStorageKeys.locale]);
    expect(window.sessionStorage.length).toBe(0);
  });
});

describe("the synced language", () => {
  it("keeps the language on screen while the synced settings choose none", () => {
    window.localStorage.setItem(localStorageKeys.locale, "ja");
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["en-US"]);
    render(<LanguageProvider><Probe /></LanguageProvider>);

    act(() => resetSettingsForTests(settingsDocument()));

    expect(screen.getByText("locale:ja")).toBeInTheDocument();
    expect(window.localStorage.getItem(localStorageKeys.locale)).toBe("ja");
  });

  // 言語は、どのリモートセッションを選んでいても、このマシンの設定から読む。
  it("keeps this machine's language while a remote session is shown", () => {
    render(<LanguageProvider><Probe /></LanguageProvider>);
    act(() => resetSettingsForTests(settingsDocument({ global: { language: "ja" } })));

    act(() => showRunTargetForTests("pelican"));

    expect(screen.getByText("locale:ja")).toBeInTheDocument();
    expect(window.localStorage.getItem(localStorageKeys.locale)).toBe("ja");
  });

  it("switches to the language the synced settings choose, and copies it", () => {
    window.localStorage.setItem(localStorageKeys.locale, "en");
    render(<LanguageProvider><Probe /></LanguageProvider>);

    act(() => resetSettingsForTests(settingsDocument({ global: { language: "ja" } })));

    expect(screen.getByText("locale:ja")).toBeInTheDocument();
    expect(window.localStorage.getItem(localStorageKeys.locale)).toBe("ja");
  });

  // ロックの前に読んだ設定は、ロック画面でも残っている。ロック中は、設定を書くことも読み直すこともできない。
  it("ロック画面で選んだ言語は、次に設定を読めるまで画面に残る", async () => {
    const stored = settingsDocument({ global: { language: "en" } });
    const locked = new ApiError("vault_locked", 409, null);
    const write = vi.spyOn(apiClient, "mutate").mockRejectedValue(locked);
    const read = vi.spyOn(apiClient, "read").mockRejectedValue(locked);
    resetSettingsForTests(stored);
    render(<LanguageProvider><Probe /></LanguageProvider>);
    expect(screen.getByText("locale:en")).toBeInTheDocument();

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "to japanese" })); });

    expect(write).toHaveBeenCalledOnce();
    expect(read).toHaveBeenCalledOnce();
    expect(screen.getByText("locale:ja")).toBeInTheDocument();

    read.mockResolvedValue(stored);
    await act(() => refreshSettings());

    expect(screen.getByText("locale:en")).toBeInTheDocument();
  });

  it("follows the browser once the settings drop the chosen language, forgetting the copy", async () => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["en-US"]);
    fakeSettingsServer({ global: { language: "ja" } });
    render(<LanguageProvider><Probe /></LanguageProvider>);
    expect(screen.getByText("locale:ja")).toBeInTheDocument();

    await act(() => updateGlobalSettings(({ language: _previous, ...settings }) => settings));

    expect(screen.getByText("locale:en")).toBeInTheDocument();
    expect(window.localStorage.getItem(localStorageKeys.locale)).toBeNull();
  });
});

describe("locale detection", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("prefers the stored choice over the browser", () => {
    window.localStorage.setItem(localStorageKeys.locale, "ja");
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["en-GB"]);

    expect(detectLocale()).toBe("ja");
  });

  it("matches a regional variant by its subtag", () => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["ja-JP"]);

    expect(detectLocale()).toBe("ja");
  });

  it("falls back to English for a language it has no catalogue for", () => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["de-DE", "fr"]);

    expect(detectLocale()).toBe("en");
  });

  it("ignores a stored value that is not a language it has", () => {
    window.localStorage.setItem(localStorageKeys.locale, "../etc/passwd");
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["en-US"]);

    expect(detectLocale()).toBe("en");
  });

  it("survives a browser that refuses storage entirely", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("access denied");
    });
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["ja"]);

    expect(detectLocale()).toBe("ja");
  });
});
