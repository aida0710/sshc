import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import { WithDeletionUndo } from "../testing/deletionUndo";
import { ToastProvider } from "../ui/ToastProvider";
import { DeletionUndoRefused, type UndoableDeletion } from "./undoableDeletion";
import { useTellDeleted } from "./useTellDeleted";

afterEach(() => vi.useRealTimers());

// DeleteButton は、押すと削除できたことを伝える画面の代わりである。
function DeleteButton({ message, deletion }: { message: string; deletion: UndoableDeletion | null }) {
  const tellDeleted = useTellDeleted();
  return <button type="button" onClick={() => tellDeleted(message, deletion)}>delete</button>;
}

function undoable(undo: () => Promise<void>, undoSeconds = 30): UndoableDeletion {
  return { undoSeconds, undo };
}

function deletionNotice(): HTMLElement | null {
  return document.querySelector("[data-deletion-undo-toast]");
}

describe("the notice of a deletion", () => {
  it("offers to undo the deletion, and undoes it once", async () => {
    const undo = vi.fn().mockResolvedValue(undefined);
    render(<WithDeletionUndo><DeleteButton message="Deleted pelican." deletion={undoable(undo)} /></WithDeletionUndo>);

    fireEvent.click(screen.getByRole("button", { name: "delete" }));
    expect(deletionNotice()).toHaveTextContent("Deleted pelican.");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));

    expect(await screen.findByText("Deletion undone.")).toBeInTheDocument();
    expect(undo).toHaveBeenCalledTimes(1);
    expect(deletionNotice()).toBeNull();
  });

  it("長い名前も1行に縮めず、削除したことを言う語と名前を全部出す", () => {
    const message = "Deleted pelican_production_kubernetes_node_pool_standby_replica_west_002.";
    render(<WithDeletionUndo><DeleteButton message={message} deletion={undoable(vi.fn())} /></WithDeletionUndo>);

    fireEvent.click(screen.getByRole("button", { name: "delete" }));
    expect(screen.getByText(message)).not.toHaveClass("truncate");
  });

  it("stays for the time the engine said the deletion can be undone, and goes away then", () => {
    vi.useFakeTimers();
    render(<WithDeletionUndo><DeleteButton message="Deleted pelican." deletion={undoable(vi.fn(), 10)} /></WithDeletionUndo>);

    fireEvent.click(screen.getByRole("button", { name: "delete" }));
    act(() => { vi.advanceTimersByTime(10_000 - 1); });
    expect(deletionNotice()).not.toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    expect(deletionNotice()).toBeNull();
  });

  it("is replaced by the notice of a later deletion, whose undo is the later one", async () => {
    const first = vi.fn().mockResolvedValue(undefined);
    const second = vi.fn().mockResolvedValue(undefined);
    render(
      <WithDeletionUndo>
        <DeleteButton message="Deleted pelican." deletion={undoable(first)} />
        <DeleteButton message="Deleted mirage." deletion={undoable(second)} />
      </WithDeletionUndo>,
    );

    const [deletePelican, deleteMirage] = screen.getAllByRole("button", { name: "delete" });
    fireEvent.click(deletePelican!);
    fireEvent.click(deleteMirage!);
    expect(document.querySelectorAll("[data-deletion-undo-toast]")).toHaveLength(1);
    expect(deletionNotice()).toHaveTextContent("Deleted mirage.");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));

    await waitFor(() => expect(second).toHaveBeenCalledTimes(1));
    expect(first).not.toHaveBeenCalled();
  });

  it("goes away when another remote session is chosen, because it undoes a deletion on the engine it left", () => {
    const deletion = undoable(vi.fn());
    const { rerender } = render(<WithDeletionUndo runTarget="dunlin"><DeleteButton message="Deleted pelican." deletion={deletion} /></WithDeletionUndo>);

    fireEvent.click(screen.getByRole("button", { name: "delete" }));
    expect(deletionNotice()).not.toBeNull();
    rerender(<WithDeletionUndo runTarget={null}><DeleteButton message="Deleted pelican." deletion={deletion} /></WithDeletionUndo>);
    expect(deletionNotice()).toBeNull();
  });

  it.each([
    ["changed_after_deletion", "Could not undo: a file the deletion changed has changed since. You can restore files one by one from History."],
    ["undo_unavailable", "This deletion can no longer be undone. You can restore it from History."],
    ["request_failed", "Could not undo the deletion."],
  ])("says why the deletion could not be undone when the engine refuses with %s", async (code, said) => {
    const undo = vi.fn().mockRejectedValue(new ApiError(code, 409, { code, message: "refused" }));
    render(<WithDeletionUndo><DeleteButton message="Deleted pelican." deletion={undoable(undo)} /></WithDeletionUndo>);

    fireEvent.click(screen.getByRole("button", { name: "delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));

    expect(await screen.findByText(said)).toBeInTheDocument();
  });

  it("エンジンに届かなかった取り消しは知らせが残り、もう一度押すと取り消せる", async () => {
    const undo = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValue(undefined);
    render(<WithDeletionUndo><DeleteButton message="Deleted pelican." deletion={undoable(undo)} /></WithDeletionUndo>);

    fireEvent.click(screen.getByRole("button", { name: "delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Could not undo the deletion.")).toBeInTheDocument();
    expect(deletionNotice()).toHaveTextContent("Deleted pelican.");

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Deletion undone.")).toBeInTheDocument();
    expect(undo).toHaveBeenCalledTimes(2);
    expect(deletionNotice()).toBeNull();
  });

  it.each([
    ["changed_after_deletion", 409, /^Could not undo: a file the deletion changed has changed since/],
    ["undo_unavailable", 409, /^This deletion can no longer be undone/],
    ["not_found", 404, /^The connection or file was not found/],
  ] as const)("もう取り消せないと断られた削除の知らせは、出し直さない（%s）", async (code, status, said) => {
    const undo = vi.fn().mockRejectedValue(new ApiError(code, status, { code, message: "refused" }));
    render(<WithDeletionUndo><DeleteButton message="Deleted pelican." deletion={undoable(undo)} /></WithDeletionUndo>);

    fireEvent.click(screen.getByRole("button", { name: "delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));

    expect(await screen.findByText(said)).toBeInTheDocument();
    expect(deletionNotice()).toBeNull();
  });

  it("says the reason a screen gave for refusing the undo", async () => {
    const undo = vi.fn().mockRejectedValue(new DeletionUndoRefused("The entry cannot be restored: id_old already exists"));
    render(<WithDeletionUndo><DeleteButton message="Moved id_old to the trash." deletion={undoable(undo)} /></WithDeletionUndo>);

    fireEvent.click(screen.getByRole("button", { name: "delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));

    expect(await screen.findByText("The entry cannot be restored: id_old already exists")).toBeInTheDocument();
  });

  it("is the short notice it always was when the time to undo is off", () => {
    render(<WithDeletionUndo><DeleteButton message="Deleted pelican." deletion={null} /></WithDeletionUndo>);

    fireEvent.click(screen.getByRole("button", { name: "delete" }));

    expect(screen.getByText("Deleted pelican.")).toBeInTheDocument();
    expect(deletionNotice()).toBeNull();
    expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  });

  it("is the short notice where no screen offers to undo", () => {
    render(<ToastProvider><DeleteButton message="Deleted pelican." deletion={undoable(vi.fn())} /></ToastProvider>);

    fireEvent.click(screen.getByRole("button", { name: "delete" }));

    expect(screen.getByText("Deleted pelican.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  });
});
