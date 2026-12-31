import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../i18n/context";
import { HostPickerDialog } from "./HostPickerDialog";
import type { DirectDestinationActions } from "./useDirectDestinationActions";

// phoneScreen makes every media query match, the way a phone answers mobileViewportQuery.
function phoneScreen(matches: boolean) {
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
    matches,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })));
}

function openPicker(initialFocus?: "search" | "close") {
  render(
    <LanguageProvider initial="en">
      <HostPickerDialog
        open
        heading="New session"
        aliases={["web-01"]}
        loadRecent={() => Promise.resolve({ connections: [] })}
        {...(initialFocus === undefined ? {} : { initialFocus })}
        onChoose={vi.fn()}
        onClose={vi.fn()}
      />
    </LanguageProvider>,
  );
}

function openPickerWith(direct?: DirectDestinationActions, aliases: string[] = ["web-01"]) {
  const onChoose = vi.fn();
  render(
    <LanguageProvider initial="en">
      <HostPickerDialog
        open
        heading="New session"
        aliases={aliases}
        loadRecent={() => Promise.resolve({ connections: [] })}
        direct={direct}
        onChoose={onChoose}
        onClose={vi.fn()}
      />
    </LanguageProvider>,
  );
  return { onChoose };
}

function directActions(overrides: Partial<DirectDestinationActions> = {}): DirectDestinationActions {
  return { connect: vi.fn(), saveAndConnect: vi.fn(), aliasFor: () => "10-0-0-5", ...overrides };
}

const search = () => screen.getByRole("searchbox", { name: "Search connections" });

// activeResult は、検索欄が指している結果（Enter で開くもの）を返す。
function activeResult(): HTMLElement {
  const active = document.getElementById(search().getAttribute("aria-activedescendant") ?? "");
  if (active === null) throw new Error("the search points at no result");
  return active;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("HostPickerDialog", () => {
  it("focuses the search when it opens on a PC", async () => {
    phoneScreen(false);
    openPicker();
    await waitFor(() => expect(screen.getByRole("searchbox", { name: "Search connections" })).toHaveFocus());
  });

  it("focuses Close on a phone, so the keyboard does not cover the list", async () => {
    phoneScreen(true);
    openPicker();
    await waitFor(() => expect(screen.getByRole("button", { name: "Close" })).toHaveFocus());
  });

  it("follows the focus the caller asks for", async () => {
    phoneScreen(false);
    openPicker("close");
    await waitFor(() => expect(screen.getByRole("button", { name: "Close" })).toHaveFocus());
  });

  it("keeps the keyboard down on a phone even when the caller asks for the search", async () => {
    phoneScreen(true);
    openPicker("search");
    await waitFor(() => expect(screen.getByRole("dialog")).toHaveFocus());
  });

  it("offers to connect to what was typed, or to save it first", async () => {
    phoneScreen(false);
    const direct = directActions();
    openPickerWith(direct);
    await userEvent.type(search(), "deploy@10.0.0.5:2222");

    await userEvent.click(screen.getByRole("button", { name: /^Connect/ }));
    expect(direct.connect).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text: "deploy@10.0.0.5:2222", user: "deploy", host: "10.0.0.5", port: 2222 }));

    await userEvent.type(search(), "deploy@10.0.0.5");
    expect(screen.getByRole("button", { name: /Connection name: 10-0-0-5/ })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: /^Save as a connection and connect/ }));
    expect(direct.saveAndConnect).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text: "deploy@10.0.0.5" }));
  });

  it("接続名は名前の字体で、ほかの行の文は画面の字体で出す", async () => {
    phoneScreen(false);
    openPickerWith(directActions());
    expect(screen.getByText("web-01")).toHaveClass("font-name");
    await userEvent.type(search(), "deploy@10.0.0.5");
    expect(screen.getByText("Save as a connection and connect")).not.toHaveClass("font-name");
  });

  it("opens what was typed with Enter: the destination, or the first connection found", async () => {
    phoneScreen(false);
    const direct = directActions();
    const { onChoose } = openPickerWith(direct, ["web-01", "web-02", "db-01"]);
    await userEvent.type(search(), "web");
    expect(activeResult()).toHaveTextContent("web-01");
    await userEvent.keyboard("{Enter}");
    expect(onChoose).toHaveBeenCalledExactlyOnceWith("web-01");
    expect(direct.connect).not.toHaveBeenCalled();

    await userEvent.type(search(), "deploy@10.0.0.5{Enter}");
    expect(direct.connect).toHaveBeenCalledOnce();
  });

  it("moves through what was found with the arrow keys, and starts over from the first when the search changes", async () => {
    phoneScreen(false);
    const { onChoose } = openPickerWith(directActions(), ["web-01", "web-02", "web-03"]);
    await userEvent.type(search(), "web{ArrowDown}");
    expect(activeResult()).toHaveTextContent("web-02");
    await userEvent.keyboard("{ArrowUp}{ArrowUp}");
    expect(activeResult()).toHaveTextContent("web-03");
    await userEvent.keyboard("-");
    expect(activeResult()).toHaveTextContent("web-01");
    await userEvent.keyboard("{ArrowDown}{Enter}");
    expect(onChoose).toHaveBeenCalledExactlyOnceWith("web-02");
  });

  it("opens nothing with Enter before anything is typed, when nothing is found, or while an input method is composing", async () => {
    phoneScreen(false);
    const { onChoose } = openPickerWith(directActions());
    await userEvent.type(search(), "{Enter}");
    await userEvent.type(search(), "nothing-like-it{Enter}");
    await userEvent.clear(search());
    await userEvent.type(search(), "web");
    fireEvent.keyDown(search(), { key: "Enter", isComposing: true });
    expect(onChoose).not.toHaveBeenCalled();
  });

  it("offers only to connect where a saved connection could not be opened", async () => {
    phoneScreen(false);
    openPickerWith(directActions({ saveAndConnect: undefined }));
    await userEvent.type(search(), "deploy@10.0.0.5");
    expect(screen.getByRole("button", { name: /^Connect/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Save as a connection/ })).toBeNull();
  });

  it("offers nothing for a search, or where the picker only finds connections", async () => {
    phoneScreen(false);
    openPickerWith(directActions());
    await userEvent.type(search(), "nothing-like-it");
    expect(screen.queryByRole("button", { name: /^Connect/ })).toBeNull();
    expect(screen.getByText("No host matches this search.")).toBeVisible();
  });

  it("ポートの付いたアドレスを入力すると、その接続先が見つかる", async () => {
    phoneScreen(false);
    const pelican = {
      identity: { path: "config", alias: "pelican" },
      file: { path: "config", absolute: "/home/tester/.ssh/config" },
      line: 1, patterns: ["pelican"], editable: true, hostName: "203.0.113.10", user: "ops", port: "2222",
    };
    render(
      <LanguageProvider initial="en">
        <HostPickerDialog open heading="Add an engine" aliases={["pelican", "web-01"]} hosts={[pelican]}
          loadRecent={() => Promise.resolve({ connections: [] })} onChoose={vi.fn()} onClose={vi.fn()} />
      </LanguageProvider>,
    );
    await userEvent.type(search(), "203.0.113.10:2222");
    expect(activeResult()).toHaveTextContent("pelican");
    expect(screen.queryByText("web-01")).toBeNull();
  });

  it("keeps a picker for files to the connections that exist", async () => {
    phoneScreen(false);
    openPickerWith();
    await userEvent.type(search(), "deploy@10.0.0.5");
    expect(screen.queryByRole("button", { name: /^Connect/ })).toBeNull();
    expect(screen.getByText("No host matches this search.")).toBeVisible();
  });
});
