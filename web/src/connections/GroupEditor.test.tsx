import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { GroupMetadata } from "../api/config";
import { ToastProvider } from "../ui/ToastProvider";
import { GroupEditor } from "./GroupEditor";

function renderEditor({ group = { name: "work" }, onSave = vi.fn().mockResolvedValue(true) }: {
  group?: GroupMetadata;
  onSave?: (next: GroupMetadata) => Promise<boolean>;
} = {}) {
  render(
    <ToastProvider>
      <GroupEditor group={group} memberCount={0} actions={[]} savedAliases={["pelican", "mirage"]} onSave={onSave} onDirtyChange={vi.fn()} />
    </ToastProvider>,
  );
}

describe("GroupEditor", () => {
  it("names the settings as the editor of a connection does", () => {
    renderEditor();
    for (const label of ["User", "Port", "SSH private key", "Connect through"]) {
      expect(screen.getByLabelText(label)).toBeInTheDocument();
    }
  });

  it("takes no typing while the changes are being saved, so that reading them back drops nothing", async () => {
    const user = userEvent.setup();
    let finish: (saved: boolean) => void = () => undefined;
    renderEditor({ onSave: () => new Promise((resolve) => { finish = resolve; }) });
    const userName = screen.getByLabelText("User");
    await user.type(userName, "deploy");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(userName).toBeDisabled();
    expect(screen.getByLabelText("Connect through")).toBeDisabled();
    await act(async () => finish(false));
    expect(userName).toBeEnabled();
    expect(userName).toHaveValue("deploy");
  });

  it("goes back to the list when a typed jump host is discarded", async () => {
    const user = userEvent.setup();
    renderEditor();
    await user.selectOptions(screen.getByLabelText("Connect through"), "Other (type it)");
    await user.type(screen.getByLabelText("Connect through (typed)"), "ops@dunlin:2222");
    await user.click(screen.getByRole("button", { name: "Discard changes" }));

    expect(screen.getByLabelText("Connect through")).toHaveDisplayValue("None (connect directly)");
    expect(screen.queryByLabelText("Connect through (typed)")).not.toBeInTheDocument();
  });

  it("has nothing to save once what was typed into an empty field is deleted again", async () => {
    const user = userEvent.setup();
    renderEditor();
    await user.type(screen.getByLabelText("User"), "deploy");
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    await user.clear(screen.getByLabelText("User"));

    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });

  it("asks for a value instead of adding a directive without one", async () => {
    const user = userEvent.setup();
    renderEditor({ group: { name: "work", settings: [{ keyword: "Compression", values: ["yes"] }] } });
    await user.type(screen.getByLabelText("Setting"), "ServerAliveInterval");
    await user.click(screen.getByRole("button", { name: "Add" }));

    expect(screen.getByText("Enter a value for ServerAliveInterval.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });
});
