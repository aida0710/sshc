import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import { knownHostsApi, type HostKeyChange, type SavedHostKey } from "../api/knownHosts";
import { HostKeyChangeCard } from "./HostKeyChangeCard";
import { HostKeyQuestionCard } from "./HostKeyQuestionCard";
import { useHostKeyChangeReview } from "./useHostKeyChangeReview";

const ownFile = "/home/ops/.ssh/known_hosts";
const savedLine: SavedHostKey = {
  path: ownFile, line: 12, digest: "sha256:line-12", hosts: ["mirage.example.test", "203.0.113.10"], hashed: false,
  keyType: "ssh-ed25519", fingerprint: "SHA256:saved", deletable: true,
};
const sharedLine: SavedHostKey = {
  ...savedLine, path: "/etc/ssh/ssh_known_hosts", line: 3, digest: "sha256:line-3", hosts: ["mirage.example.test"], fingerprint: "SHA256:shared", deletable: false,
};

function changeOf(...savedKeys: SavedHostKey[]): HostKeyChange {
  return { alias: "mirage", hostName: "mirage.example.test", keyType: "ssh-ed25519", fingerprint: "SHA256:offered", savedKeys };
}

// asking は、つなぎ直した接続が、known_hosts に無い鍵を受け入れるかを尋ねているホストである。
function Review({ change, opensByItself = false, asking, onRemoved }: {
  change: HostKeyChange | undefined; opensByItself?: boolean; asking?: { alias: string; hostName: string } | undefined; onRemoved: () => void;
}) {
  const review = useHostKeyChangeReview({ change, opensByItself, onRemoved });
  return (
    <>
      <button type="button" onClick={review.open}>review</button>
      {review.reviewed === null ? null : (
        <HostKeyChangeCard change={review.reviewed} review={review} focus={{ take: () => true, giveBack: () => undefined }} />
      )}
      {asking === undefined ? null : (
        <HostKeyQuestionCard question={{ ...asking, keyType: "ssh-ed25519", fingerprint: "SHA256:offered" }} keyWasRemoved={review.removedKeyOf(asking)}
          hostKeyAnswer={{ answer: () => {}, answering: null }} focus={{ take: () => true, giveBack: () => undefined }} />
      )}
    </>
  );
}

const removeButton = { name: "Remove old key and reconnect" };

async function openReview(change: HostKeyChange) {
  const onRemoved = vi.fn();
  const { rerender } = render(<Review change={change} onRemoved={onRemoved} />);
  await userEvent.click(screen.getByRole("button", { name: "review" }));
  return {
    onRemoved,
    show: (next: HostKeyChange | undefined, asking?: { alias: string; hostName: string }) =>
      rerender(<Review change={next} asking={asking} onRemoved={onRemoved} />),
  };
}

afterEach(() => { vi.restoreAllMocks(); });

describe("変わったホスト鍵を確かめる枠", () => {
  it("今回の鍵と、保存済みの鍵の行とその行のホストの名前をすべて見せる", async () => {
    await openReview(changeOf(savedLine));

    const card = screen.getByRole("region", { name: "The host key of mirage changed" });
    expect(card).toHaveTextContent("ED25519 SHA256:offered");
    expect(card).toHaveTextContent("ED25519 SHA256:saved");
    expect(card).toHaveTextContent("known_hosts line 12 · mirage.example.test, 203.0.113.10");
    // ボタンではなく枠がフォーカスを取るので、ターミナルに打った Enter で鍵を削除しない。
    expect(card).toHaveFocus();
  });

  it("削除を選ぶと、見せた行だけを削除してから再接続する", async () => {
    const remove = vi.spyOn(knownHostsApi, "deleteKnownHosts").mockResolvedValue({ changed: true, transactionId: "removed" });
    const secondLine = { ...savedLine, line: 15, digest: "sha256:line-15" };
    const { onRemoved } = await openReview(changeOf(savedLine, secondLine));

    await userEvent.click(screen.getByRole("button", removeButton));

    expect(remove).toHaveBeenCalledExactlyOnceWith([{ line: 12, digest: "sha256:line-12" }, { line: 15, digest: "sha256:line-15" }], ownFile);
    await waitFor(() => expect(onRemoved).toHaveBeenCalledOnce());
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("古い鍵を削除したホストには新しい鍵だと言い、踏み台など別のホストには初めての接続先だと言う", async () => {
    vi.spyOn(knownHostsApi, "deleteKnownHosts").mockResolvedValue({ changed: true, transactionId: "removed" });
    const { onRemoved, show } = await openReview(changeOf(savedLine));
    await userEvent.click(screen.getByRole("button", removeButton));
    await waitFor(() => expect(onRemoved).toHaveBeenCalledOnce());

    show(undefined, { alias: "mirage", hostName: "mirage.example.test" });
    expect(screen.getByRole("region")).toHaveTextContent("This is the new host key");

    show(undefined, { alias: "pelican", hostName: "pelican.example.test" });
    expect(screen.getByRole("region")).toHaveTextContent("First connection to this host");
  });

  it("キャンセルすると、何も削除せず再接続もしない", async () => {
    const remove = vi.spyOn(knownHostsApi, "deleteKnownHosts");
    const { onRemoved } = await openReview(changeOf(savedLine));

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("region")).toBeNull();
    expect(remove).not.toHaveBeenCalled();
    expect(onRemoved).not.toHaveBeenCalled();
  });

  it("削除できなかったときは再接続せず、枠を開いたまま知らせる", async () => {
    vi.spyOn(knownHostsApi, "deleteKnownHosts").mockRejectedValue(new ApiError("external_change", 409, null));
    const { onRemoved } = await openReview(changeOf(savedLine));

    await userEvent.click(screen.getByRole("button", removeButton));

    expect(await screen.findByText("The old key could not be removed. Reconnect and review the key again.")).toBeVisible();
    expect(screen.getByRole("button", removeButton)).toBeEnabled();
    expect(onRemoved).not.toHaveBeenCalled();
  });

  it("sshcが書き換えないファイルにも古い鍵があるときは、削除を出さずファイルと行を示す", async () => {
    await openReview(changeOf(savedLine, sharedLine));

    expect(screen.queryByRole("button", removeButton)).toBeNull();
    expect(screen.getByRole("region")).toHaveTextContent("/etc/ssh/ssh_known_hosts line 3 · mirage.example.test");
  });

  it("自分から開く画面では、断ったときに枠を出し、キャンセルすると閉じたままにして、また開ける", async () => {
    const { rerender } = render(<Review change={changeOf(savedLine)} opensByItself onRemoved={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    rerender(<Review change={changeOf(savedLine)} opensByItself onRemoved={vi.fn()} />);
    expect(screen.queryByRole("region")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "review" }));
    expect(screen.getByRole("region")).toBeVisible();
  });

  it("接続し直してまた断られたときは、開き直すまで枠を出さない", async () => {
    const { show } = await openReview(changeOf(savedLine));

    show(undefined);
    show(changeOf(savedLine));

    expect(screen.queryByRole("region")).toBeNull();
  });
});
