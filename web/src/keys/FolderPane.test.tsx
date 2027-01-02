import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { FolderPane } from "./FolderPane";
import type { FolderRow } from "./organizer";

const rows: FolderRow[] = [
  { folder: { kind: "all" }, count: 3, depth: 0, moveTarget: null },
  { folder: { kind: "group", name: "work" }, count: 2, depth: 1, moveTarget: { kind: "group", name: "work" } },
  { folder: { kind: "group", name: "work/ci" }, count: 0, depth: 2, moveTarget: { kind: "group", name: "work/ci" } },
  { folder: { kind: "group", name: "pelican" }, count: 1, depth: 1, moveTarget: null },
  { folder: { kind: "ungrouped" }, count: 1, depth: 0, moveTarget: { kind: "ungrouped" } },
];

function paint(overrides: Partial<Parameters<typeof FolderPane>[0]> = {}) {
  const onSelect = vi.fn();
  const onDropInto = vi.fn();
  const create = vi.fn();
  render(
    <FolderPane
      rows={rows}
      selected={{ kind: "all" }}
      dragging={false}
      onSelect={onSelect}
      onDropInto={onDropInto}
      groupNames={["work", "work/ci"]}
      groupFromFolder={{ creating: null, failure: null, create }}
      groupCreationDisabled={false}
      {...overrides}
    />,
  );
  return { onSelect, onDropInto, create };
}

// rowWithFolder は、宣言していないフォルダ name だけを足した一覧である。
function rowWithFolder(name: string): FolderRow[] {
  return [rows[0]!, { folder: { kind: "group", name }, count: 1, depth: 1, moveTarget: null }];
}

describe("FolderPane", () => {
  it("lists every folder with what is directly inside it", () => {
    paint();

    expect(screen.getByRole("button", { name: "All keys, 3" })).toHaveTextContent("3");
    expect(screen.getByRole("button", { name: "work/ci, 0" })).toHaveTextContent("0");
    expect(screen.getByRole("button", { name: "No group, 1" })).toHaveTextContent("1");
  });

  it("marks the folder being shown", () => {
    paint({ selected: { kind: "group", name: "work" } });

    expect(screen.getByRole("button", { name: "work, 2" })).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("button", { name: "All keys, 3" })).toHaveAttribute("aria-current", "false");
  });

  it("opens a folder when it is chosen", async () => {
    const user = userEvent.setup();
    const { onSelect } = paint();

    await user.click(screen.getByRole("button", { name: "work, 2" }));

    expect(onSelect).toHaveBeenCalledWith({ kind: "group", name: "work" });
  });

  it("takes keys dropped onto a folder", () => {
    const { onDropInto } = paint({ dragging: true });

    fireEvent.drop(screen.getByRole("button", { name: "work/ci, 0" }));

    expect(onDropInto).toHaveBeenCalledWith({ kind: "group", name: "work/ci" });
  });

  it("takes keys dropped onto the folder for keys that belong to none", () => {
    const { onDropInto } = paint({ dragging: true });

    fireEvent.drop(screen.getByRole("button", { name: "No group, 1" }));

    expect(onDropInto).toHaveBeenCalledWith({ kind: "ungrouped" });
  });

  it("refuses a key dropped onto a folder that is not a declared group", () => {
    const { onDropInto } = paint({ dragging: true });

    fireEvent.drop(screen.getByRole("button", { name: "pelican, 1" }));

    expect(onDropInto).not.toHaveBeenCalled();
  });

  it("offers to make a group only of a folder that is not a declared group", async () => {
    const user = userEvent.setup();
    const { create } = paint();

    // work と work/ci は宣言したグループなので、ボタンは pelican の1つだけである。
    await user.click(screen.getByRole("button", { name: "Make it a group" }));

    expect(create).toHaveBeenCalledWith("pelican");
  });

  it("offers it under the select of a narrow list for the folder that is open", () => {
    paint({ selected: { kind: "group", name: "pelican" } });

    // 幅の広い一覧の行と、幅の狭い一覧の選択欄の下の2つ。どちらか一方だけを CSS が表示する。
    expect(screen.getAllByRole("button", { name: "Make it a group" })).toHaveLength(2);
  });

  it.each([
    { folder: "old keys", reason: /Use letters, numbers, dot, dash, or underscore/ },
    { folder: "old keys/ci", reason: /Use letters, numbers, dot, dash, or underscore/ },
    { folder: "config", reason: /OpenSSH or sshc uses the name config/ },
    { folder: "Work", reason: /A group with this name already exists/ },
    { folder: "a/b/c/d/e/f/g", reason: /at most 6 levels deep/ },
  ])("says why the folder $folder cannot become a group instead of offering it", async ({ folder, reason }) => {
    const user = userEvent.setup();
    paint({ rows: rowWithFolder(folder) });

    expect(screen.queryByRole("button", { name: "Make it a group" })).not.toBeInTheDocument();
    await user.click(screen.getByText("Cannot be a group"));

    expect(screen.getByText(reason)).toBeVisible();
  });

  it("says under the folder why it could not be made a group", () => {
    paint({ groupFromFolder: { creating: null, failure: { folder: "pelican", message: "Nothing was written." }, create: vi.fn() } });

    expect(screen.getByRole("alert")).toHaveTextContent("Nothing was written.");
  });

  it("waits with making a group while another is being made", () => {
    paint({ rows: [...rows, ...rowWithFolder("dunlin").slice(1)], groupFromFolder: { creating: "pelican", failure: null, create: vi.fn() } });

    expect(screen.getByRole("button", { name: "Adding…" })).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("button", { name: "Make it a group" })).toBeDisabled();
  });

  it("refuses a key dropped onto all keys, which is a filter and not a place", () => {
    const { onDropInto } = paint({ dragging: true });

    fireEvent.drop(screen.getByRole("button", { name: "All keys, 3" }));

    expect(onDropInto).not.toHaveBeenCalled();
  });
});
