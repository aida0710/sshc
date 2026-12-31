import { fireEvent, render, screen, within } from "@testing-library/react";
import { fakeSettingsServer } from "../testing/settingsServer";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Overview } from "../api/config";
import type { RecentConnection } from "../api/recentConnections";
import { QuickConnectBrowser } from "./QuickConnectBrowser";

const overview = {
  entry: { absolute: "/Users/test/.ssh/config", path: "config" },
  files: [],
  hosts: [
    {
      identity: { path: "connections/home/nas.conf", alias: "nas" },
      file: { absolute: "/Users/test/.ssh/connections/home/nas.conf", path: "connections/home/nas.conf" },
      line: 1,
      patterns: ["nas"],
      editable: true,
      group: "home",
      hostName: "nas.lan",
      user: "admin",
      port: "22",
    },
    {
      identity: { path: "connections/home/lab/eu.conf", alias: "eu-api" },
      file: { absolute: "/Users/test/.ssh/connections/home/lab/eu.conf", path: "connections/home/lab/eu.conf" },
      line: 1,
      patterns: ["eu-api"],
      editable: true,
      group: "home/lab",
      hostName: "eu.example",
      user: "deploy",
      port: "2222",
    },
    {
      identity: { path: "config", alias: "bastion" },
      file: { absolute: "/Users/test/.ssh/config", path: "config" },
      line: 4,
      patterns: ["bastion"],
      editable: true,
      hostName: "203.0.113.10",
      user: "ops",
      port: "22",
    },
  ],
  groups: [
    { name: "home", directory: "connections/home", keyDirectory: "keys/home", memberCount: 2, directoryPresent: true },
    { name: "home/lab", directory: "connections/home/lab", keyDirectory: "keys/home/lab", memberCount: 1, directoryPresent: true },
  ],
  metadata: {
    schemaVersion: 10, presets: [{ id: "default" }],
    hosts: [
      { identity: { path: "connections/home/lab/eu.conf", alias: "eu-api" }, tags: ["production"] },
    ],
  },
  diagnostics: [],
  notices: [],
  pending: [],
} as Overview;

const recent = [{
  alias: "nas",
  hostName: "old-nas.example",
  user: "previous-user",
  port: "2200",
  lastConnectedAt: "2026-08-24T15:30:00Z",
}] as RecentConnection[];

function renderBrowser(overrides: Partial<React.ComponentProps<typeof QuickConnectBrowser>> = {}) {
  return render(
    <QuickConnectBrowser
      overview={overview}
      recent={recent}
      launching=""
      onConnect={vi.fn()}
      onOpenSettings={vi.fn()}
      {...overrides}
    />,
  );
}

describe("QuickConnectBrowser", () => {
  beforeEach(() => {
    fakeSettingsServer();
  });

  afterEach(() => vi.restoreAllMocks());

  it("shows detected OS icons, manual overrides, and unknown hosts", () => {
    const data = structuredClone(overview);
    data.metadata.hosts = [
      { identity: data.hosts[0]!.identity, detectedOS: "ubuntu" },
      { identity: data.hosts[1]!.identity, detectedOS: "redhat", os: "debian" },
    ];
    renderBrowser({ overview: data });
    expect(screen.getByRole("img", { name: "Ubuntu" })).toBeVisible();
    expect(screen.getByRole("img", { name: "Debian" })).toBeVisible();
    expect(screen.queryByRole("img", { name: "Red Hat Enterprise Linux" })).not.toBeInTheDocument();
    expect(screen.getByRole("img", { name: "OS unknown" })).toBeVisible();
  });

  it("gives the search the whole row on a phone and puts the layout switch, small, at the end of the count's row", () => {
    vi.stubGlobal("matchMedia", vi.fn((query: string) => ({ matches: true, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    try {
      renderBrowser();
      const layout = screen.getByRole("group", { name: "Connection layout" });
      expect(layout.parentElement).toContainElement(screen.getByRole("heading", { name: "3 total" }));
      for (const button of within(layout).getAllByRole("button")) expect(button).toHaveAttribute("data-touch-compact");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("names the group of a grouped connection", () => {
    renderBrowser();

    const nas = screen.getByRole("button", { name: /^Connect to nas\./u });
    expect(within(nas).getByText("home")).toHaveAttribute("title", "home");
  });

  it("opens a card's menu on a right click or a long press, without connecting", () => {
    const onConnect = vi.fn();
    renderBrowser({ onConnect });

    const card = screen.getByRole("button", { name: /^Connect to nas\./u }).closest("li")!;
    fireEvent.contextMenu(card);
    expect(screen.getByRole("menuitem", { name: "Open connection settings" })).toBeVisible();
    expect(onConnect).not.toHaveBeenCalled();
  });

  it("orders recent connections first and shows the resolved destination", () => {
    renderBrowser();

    const groupGrid = screen.getByRole("group", { name: "Filter connections by group" });
    expect(within(groupGrid).getAllByRole("button")).toHaveLength(1);
    expect(screen.getByRole("heading", { name: "3 total" })).toBeInTheDocument();

    const list = screen.getByRole("list", { name: "Available connections" });
    const cards = within(list).getAllByRole("listitem");
    expect(cards[0]).toHaveTextContent("nas");
    expect(cards[1]).toHaveTextContent("bastion");
    expect(cards[2]).toHaveTextContent("eu-api");
    expect(cards[0]).toHaveTextContent("admin@nas.lan");
  });

  it("drills into direct child groups and aggregates every descendant connection", async () => {
    renderBrowser();

    expect(screen.queryByRole("button", { name: "Open home/lab, 1 connections" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Open home, 2 connections" }));

    expect(screen.getByRole("navigation", { name: "Selected group" })).toHaveTextContent("All/home");
    expect(screen.getByRole("heading", { name: "2 of 3" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open home/lab, 1 connections" })).toBeInTheDocument();
    expect(screen.getByText("nas")).toBeInTheDocument();
    expect(screen.getByText("eu-api")).toBeInTheDocument();
    expect(screen.queryByText("bastion")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Open home/lab, 1 connections" }));
    expect(screen.queryByRole("group", { name: "Filter connections by group" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "1 of 3" })).toBeInTheDocument();
    expect(screen.queryByText("nas")).toBeNull();
    expect(screen.getByText("eu-api")).toBeInTheDocument();

    await userEvent.click(within(screen.getByRole("navigation", { name: "Selected group" })).getByRole("button", { name: "All" }));
    expect(screen.getByRole("heading", { name: "3 total" })).toBeInTheDocument();
    expect(screen.getByText("bastion")).toBeInTheDocument();
  });

  it("searches only inside the selected group subtree", async () => {
    renderBrowser();

    await userEvent.click(screen.getByRole("button", { name: "Open home, 2 connections" }));

    await userEvent.type(screen.getByRole("searchbox", { name: "Search connections" }), "production");
    expect(screen.queryByText("nas")).toBeNull();
    expect(screen.getByText("eu-api")).toBeInTheDocument();
  });

  it("カードに表示しているアドレスを入力すると、その接続先だけを表示する", async () => {
    renderBrowser();

    await userEvent.type(screen.getByRole("searchbox", { name: "Search connections" }), "deploy@eu.example:2222");
    expect(screen.getByText("eu-api")).toBeInTheDocument();
    expect(screen.queryByText("nas")).toBeNull();
    expect(screen.queryByText("bastion")).toBeNull();
  });

  it("selects with one mouse click, connects with a double click, and connects with one touch", async () => {
    const connect = vi.fn();
    renderBrowser({ onConnect: connect });

    const nas = screen.getByRole("button", { name: /^Connect to nas\./ });
    fireEvent.pointerDown(nas, { pointerType: "mouse" });
    fireEvent.click(nas);
    expect(connect).not.toHaveBeenCalled();
    expect(nas).toHaveAttribute("aria-pressed", "true");

    fireEvent.doubleClick(nas);
    expect(connect).toHaveBeenCalledWith("nas");

    connect.mockClear();
    const eu = screen.getByRole("button", { name: /^Connect to eu-api\./ });
    fireEvent.pointerDown(eu, { pointerType: "touch" });
    fireEvent.click(eu);
    expect(connect).toHaveBeenCalledWith("eu-api");

    connect.mockClear();
    nas.focus();
    await userEvent.keyboard("{Enter}");
    expect(connect).toHaveBeenCalledExactlyOnceWith("nas");

    connect.mockClear();
    await userEvent.keyboard(" ");
    expect(connect).toHaveBeenCalledExactlyOnceWith("nas");
  });

  it("chooses the first connection found, moves with the arrow keys, and connects with Enter from the search", async () => {
    const connect = vi.fn();
    renderBrowser({ onConnect: connect });
    const search = screen.getByRole("searchbox", { name: "Search connections" });
    const chosen = () => screen.queryAllByRole("button", { pressed: true }).filter((button) => button.closest("li") !== null).map((button) => button.getAttribute("aria-label"));

    await userEvent.type(search, "{Enter}");
    expect(connect).not.toHaveBeenCalled();
    expect(chosen()).toEqual([]);

    await userEvent.type(search, "eu");
    expect(chosen()).toEqual([expect.stringMatching(/^Connect to eu-api\./)]);
    await userEvent.keyboard("{Enter}");
    expect(connect).toHaveBeenCalledExactlyOnceWith("eu-api");

    connect.mockClear();
    await userEvent.clear(search);
    await userEvent.type(search, "home");
    expect(chosen()).toEqual([expect.stringMatching(/^Connect to nas\./)]);
    await userEvent.keyboard("{ArrowDown}{Enter}");
    expect(connect).toHaveBeenCalledExactlyOnceWith("eu-api");
  });

  it("keeps the action menu independent of selecting a card", async () => {
    const connect = vi.fn();
    renderBrowser({ onConnect: connect });

    const button = screen.getByRole("button", { name: /^Connect to nas\./ });
    const card = button.closest("li")!;
    await userEvent.click(button);
    expect(connect).not.toHaveBeenCalled();
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(within(card).queryByRole("button", { name: "Connect" })).not.toBeInTheDocument();

    await userEvent.click(within(card).getByRole("button", { name: "Actions for nas" }));
    expect(connect).not.toHaveBeenCalled();
    expect(screen.getByRole("menu")).toBeVisible();
  });

  it("shows the pending host and prevents another launch while opening", async () => {
    const connect = vi.fn();
    renderBrowser({ onConnect: connect, launching: "nas" });
    const opening = screen.getByRole("button", { name: "Opening nas…" });
    expect(opening).toBeDisabled();
    expect(opening).toHaveTextContent("Opening…");
    expect(opening.closest("li")).toHaveAttribute("aria-busy", "true");
    expect(opening).toHaveAttribute("aria-busy", "true");
    const another = screen.getByRole("button", { name: /^Connect to eu-api\./ });
    expect(another).toBeDisabled();
    expect(another).toHaveAttribute("aria-busy", "false");
    await userEvent.click(another);
    expect(connect).not.toHaveBeenCalled();
  });

  it("persists the selected display mode", async () => {
    const first = renderBrowser();
    const layout = screen.getByRole("group", { name: "Connection layout" });
    await userEvent.click(within(layout).getByRole("button", { name: "List" }));
    expect(screen.getByRole("list", { name: "Available connections" })).toHaveClass("flex", "flex-col");
    first.unmount();

    renderBrowser();
    expect(within(screen.getByRole("group", { name: "Connection layout" })).getByRole("button", { name: "List" })).toHaveAttribute("aria-pressed", "true");
  });

  it("keeps settings and connect as explicit menu actions", async () => {
    const connect = vi.fn();
    const openSettings = vi.fn();
    renderBrowser({ onConnect: connect, onOpenSettings: openSettings });

    await userEvent.click(screen.getByRole("button", { name: "Actions for nas" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Open connection settings" }));
    expect(openSettings).toHaveBeenCalledWith("/connections/servers?path=connections%2Fhome%2Fnas.conf&host=nas&panel=basic");
    expect(connect).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Actions for nas" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Connect" }));
    expect(connect).toHaveBeenCalledWith("nas");
  });
});
