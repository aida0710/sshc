import { act, fireEvent, render, screen } from "@testing-library/react";
import { useEffect } from "react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiClient } from "../api/client";
import { ThemeProvider, useTheme } from "./context";
import { localStorageKeys } from "../ui/browserStorageKeys";
import { keepChosenScreenPresets, resetChosenScreenPresetsForTests } from "../settings/remoteSessionScreenPresets";
import { refreshSettings, resetSettingsForTests, showRunTargetForTests } from "../settings/settingsStore";
import { settingsDocument } from "../testing/settingsServer";

let prefersDark = false;
const listeners = new Set<() => void>();

beforeEach(() => {
  prefersDark = false;
  listeners.clear();
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    get matches() {
      return query.includes("dark") && prefersDark;
    },
    media: query,
    addEventListener: (_: string, handler: () => void) => listeners.add(handler),
    removeEventListener: (_: string, handler: () => void) => listeners.delete(handler),
  }));
});

afterEach(() => {
  vi.restoreAllMocks();
  resetChosenScreenPresetsForTests();
  window.localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.removeAttribute("data-scheme");
});

function Probe() {
  const { theme, setTheme, resolved } = useTheme();
  return (
    <div>
      <span>{`choice ${theme} resolved ${resolved}`}</span>
      <button type="button" onClick={() => setTheme("dark")}>go dark</button>
    </div>
  );
}

describe("ThemeProvider", () => {
  it("keeps the theme on screen while the preset in use chooses none", () => {
    window.localStorage.setItem(localStorageKeys.theme, "light");
    render(<ThemeProvider><Probe /></ThemeProvider>);

    act(() => resetSettingsForTests(settingsDocument()));

    expect(screen.getByText("choice light resolved light")).toBeInTheDocument();
    expect(window.localStorage.getItem(localStorageKeys.theme)).toBe("light");
  });

  // リモートセッションでも、画面はこのマシンのプリセットで描く。その接続先に選んだプリセットがテーマを選んで
  // いなければ、前のプリセットのテーマを残さない。
  it("draws with the default theme once the preset chosen for a remote session chooses none", () => {
    render(<ThemeProvider><Probe /></ThemeProvider>);
    act(() => resetSettingsForTests(settingsDocument({ presets: [{ id: "default", appearance: { theme: "light" } }, { id: "phone", name: "Phone" }] })));
    expect(screen.getByText("choice light resolved light")).toBeInTheDocument();

    act(() => {
      keepChosenScreenPresets({ engines: [{ id: "pelican", alias: "pelican", connected: true, screenPreset: "phone" }] });
      showRunTargetForTests("pelican");
    });

    expect(screen.getByText("choice dark resolved dark")).toBeInTheDocument();
    expect(window.localStorage.getItem(localStorageKeys.theme)).toBe("dark");
  });

  // このマシンが使うプリセットがテーマを選んでいないとき、別のプリセットを選んだリモートセッションへ行って戻っても、
  // 行く前のテーマで描く。
  it("draws a preset that chooses none with the theme it had before another preset was read", () => {
    window.localStorage.setItem(localStorageKeys.theme, "light");
    render(<ThemeProvider><Probe /></ThemeProvider>);
    act(() => resetSettingsForTests(settingsDocument({ presets: [{ id: "default" }, { id: "phone", name: "Phone", appearance: { theme: "dark" } }] })));
    expect(screen.getByText("choice light resolved light")).toBeInTheDocument();

    act(() => {
      keepChosenScreenPresets({ engines: [{ id: "pelican", alias: "pelican", connected: true, screenPreset: "phone" }] });
      showRunTargetForTests("pelican");
    });
    expect(screen.getByText("choice dark resolved dark")).toBeInTheDocument();
    act(() => showRunTargetForTests(null));

    expect(screen.getByText("choice light resolved light")).toBeInTheDocument();
    expect(window.localStorage.getItem(localStorageKeys.theme)).toBe("light");
  });

  // 接続先のプリセットのテーマは読まない。接続先のテーマは、接続先自身の画面のものである。
  it("keeps this machine's theme in a remote session that chose no preset", () => {
    render(<ThemeProvider><Probe /></ThemeProvider>);
    act(() => resetSettingsForTests(settingsDocument({ presets: [{ id: "default", appearance: { theme: "light" } }] })));

    act(() => showRunTargetForTests("pelican"));

    expect(screen.getByText("choice light resolved light")).toBeInTheDocument();
  });

  // リモートセッションを開いたまま読み込み直すと、選んだプリセットの一覧を読むまで、このマシンが使うプリセットが
  // 読まれる。そのあいだに、写しておいたテーマ（選んだプリセットのもの）をそのプリセットのテーマとして覚えない。
  it("does not take the copied theme for this machine's preset before the preset chosen for the remote session is known", () => {
    window.localStorage.setItem(localStorageKeys.theme, "light");
    render(<ThemeProvider><Probe /></ThemeProvider>);
    act(() => resetSettingsForTests(settingsDocument({
      presets: [{ id: "default" }, { id: "phone", name: "Phone", appearance: { theme: "light" } }],
      state: { facts: { os: "linux" }, interface: { runTarget: "pelican" } },
    })));
    act(() => showRunTargetForTests("pelican"));
    act(() => keepChosenScreenPresets({ engines: [{ id: "pelican", alias: "pelican", connected: true, screenPreset: "phone" }] }));
    expect(screen.getByText("choice light resolved light")).toBeInTheDocument();

    act(() => showRunTargetForTests(null));

    expect(screen.getByText("choice dark resolved dark")).toBeInTheDocument();
  });

  it("switches to the theme of the preset in use, and copies it", () => {
    window.localStorage.setItem(localStorageKeys.theme, "light");
    render(<ThemeProvider><Probe /></ThemeProvider>);

    act(() => resetSettingsForTests(settingsDocument({ presets: [{ id: "default", appearance: { theme: "dark" } }] })));

    expect(screen.getByText("choice dark resolved dark")).toBeInTheDocument();
    expect(window.localStorage.getItem(localStorageKeys.theme)).toBe("dark");
  });

  // ロックの前に読んだ設定は、ロック画面でも残っている。ロック中は、設定を書くことも読み直すこともできない。
  it("ロック画面で選んだテーマは、次に設定を読めるまで画面に残る", async () => {
    const stored = settingsDocument({ presets: [{ id: "default", appearance: { theme: "light" } }] });
    const locked = new ApiError("vault_locked", 409, null);
    const write = vi.spyOn(apiClient, "mutate").mockRejectedValue(locked);
    const read = vi.spyOn(apiClient, "read").mockRejectedValue(locked);
    resetSettingsForTests(stored);
    render(<ThemeProvider><Probe /></ThemeProvider>);
    expect(screen.getByText("choice light resolved light")).toBeInTheDocument();

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "go dark" })); });

    expect(write).toHaveBeenCalledOnce();
    expect(read).toHaveBeenCalledOnce();
    expect(screen.getByText("choice dark resolved dark")).toBeInTheDocument();

    read.mockResolvedValue(stored);
    await act(() => refreshSettings());

    expect(screen.getByText("choice light resolved light")).toBeInTheDocument();
  });

  it("starts in the dark product theme when nothing was chosen", () => {
    render(<ThemeProvider><Probe /></ThemeProvider>);

    expect(screen.getByText("choice dark resolved dark")).toBeInTheDocument();
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
  });

  it("keeps the dark default when the system says dark", () => {
    prefersDark = true;
    render(<ThemeProvider><Probe /></ThemeProvider>);

    expect(screen.getByText("choice dark resolved dark")).toBeInTheDocument();
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
  });

  it("remembers a chosen theme and stamps it", async () => {
    const user = userEvent.setup();
    render(<ThemeProvider><Probe /></ThemeProvider>);

    await user.click(screen.getByRole("button", { name: "go dark" }));

    expect(screen.getByText("choice dark resolved dark")).toBeInTheDocument();
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(window.localStorage.getItem(localStorageKeys.theme)).toBe("dark");
  });

  it("ignores the system once a theme was chosen", async () => {
    const user = userEvent.setup();
    render(<ThemeProvider initial="light"><Probe /></ThemeProvider>);

    await user.click(screen.getByRole("button", { name: "go dark" }));
    prefersDark = true;
    for (const handler of listeners) handler();

    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
  });

  it("picks the system back up when the choice returns to it", async () => {
    const user = userEvent.setup();

    function Returner() {
      const { setTheme, resolved } = useTheme();
      return (
        <div>
          <span>{`resolved ${resolved}`}</span>
          <button type="button" onClick={() => setTheme("system")}>go system</button>
        </div>
      );
    }

    render(<ThemeProvider initial="light"><Returner /></ThemeProvider>);
    expect(screen.getByText("resolved light")).toBeInTheDocument();

    prefersDark = true;
    for (const handler of listeners) handler();
    await user.click(screen.getByRole("button", { name: "go system" }));

    expect(screen.getByText("resolved dark")).toBeInTheDocument();
  });

  it("puts the theme on the page before a child's effect reads the page's colours", () => {
    // The terminal and Android's system bars read the theme's colours from the stylesheet in an effect.
    const seen: string[] = [];
    let choose: (theme: "light") => void = () => undefined;
    function Reader() {
      const { resolved, setTheme } = useTheme();
      choose = setTheme;
      useEffect(() => {
        seen.push(`${resolved} on page ${document.documentElement.getAttribute("data-theme")}`);
      }, [resolved]);
      return null;
    }

    render(<ThemeProvider initial="dark"><Reader /></ThemeProvider>);
    act(() => choose("light"));

    expect(seen).toEqual(["dark on page dark", "light on page light"]);
    expect(document.documentElement.getAttribute("data-scheme")).toBe("light");
  });
});
