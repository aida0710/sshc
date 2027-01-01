import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import type { SyncDirection, SyncPushDraft } from "../api/sync";
import type { Translate } from "../i18n/context";
import { SyncDirectionDialog } from "./SyncDirectionDialog";

const t: Translate = (key) => key;

const draft: SyncPushDraft = {
  message: "2 changes",
  added: 1,
  modified: 1,
  removed: 0,
  paths: { added: ["id_dunlin"], modified: ["config"], removed: [] },
};

function open(current: SyncDirection, syncPushDraft: () => Promise<SyncPushDraft>, translate: Translate = t) {
  const onSubmit = vi.fn();
  render(
    <SyncDirectionDialog
      api={{ syncPushDraft }}
      current={current}
      busy={false}
      error=""
      errorCode=""
      t={translate}
      onClose={vi.fn()}
      onSubmit={onSubmit}
    />,
  );
  const dialog = screen.getByRole("dialog");
  const choose = (direction: SyncDirection) => fireEvent.change(within(dialog).getByRole("combobox"), { target: { value: direction } });
  const change = within(dialog).getByRole("button", { name: "sync.changeDirection" });
  return { dialog, choose, change, onSubmit };
}

describe("SyncDirectionDialog", () => {
  it("lists what the next send carries before a receive-only machine starts sending", async () => {
    const { dialog, choose, change, onSubmit } = open("pull", () => Promise.resolve(draft));
    choose("both");

    expect(await within(dialog).findByText("sync.directionDialog.willSend")).toBeVisible();
    expect(within(dialog).getByText("id_dunlin")).toBeVisible();
    expect(within(dialog).getByText("config")).toBeVisible();
    fireEvent.click(change);
    expect(onSubmit).toHaveBeenCalledWith("both");
  });

  it("does not let a receive-only machine start sending while the list cannot be read", async () => {
    const { dialog, choose, change } = open("pull", () => Promise.reject(new Error("vault locked")));
    choose("push");

    expect(await within(dialog).findByText("sync.directionDialog.listFailed")).toBeVisible();
    expect(change).toBeDisabled();
  });

  it("names the local file that keeps the list from being read", async () => {
    const refused = new ApiError("sync_local_path_unportable", 409, {
      code: "sync_local_path_unportable",
      message: "request rejected",
      path: "connections/aux.conf",
    });
    const describePath: Translate = (key, values) => values?.path === undefined ? key : `${key} ${values.path}`;
    const { dialog, choose, change } = open("pull", () => Promise.reject(refused), describePath);
    choose("both");

    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent("sync.directionDialog.listFailed");
    expect(alert).toHaveTextContent("sync.localPathUnportableAt connections/aux.conf");
    expect(change).toBeDisabled();
  });

  it("lists the changes that stay behind when a machine stops sending", async () => {
    const { dialog, choose, change } = open("both", () => Promise.resolve(draft));
    choose("pull");

    expect(await within(dialog).findByText("sync.directionDialog.willKeep")).toBeVisible();
    expect(within(dialog).getByText("id_dunlin")).toBeVisible();
    expect(change).toBeEnabled();
  });

  it("changes nothing until another direction is chosen", async () => {
    const { dialog, change } = open("both", () => Promise.resolve(draft));
    expect(change).toBeDisabled();
    // 同じ方向のままでは、扱いの変わる変更は無いので並べない。
    await Promise.resolve();
    expect(within(dialog).queryByText("id_dunlin")).toBeNull();
  });
});
