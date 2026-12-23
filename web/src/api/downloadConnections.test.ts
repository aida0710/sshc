import { describe, expect, it, vi } from "vitest";
import { fakeWebLocks } from "../testing/webLocks";
import { DownloadConnections, maximumDownloads, type DownloadConnection } from "./downloadConnections";

const never = new AbortController().signal;
const settle = () => new Promise((resolve) => setTimeout(resolve));

async function readyConnections(connections: DownloadConnections, count: number): Promise<DownloadConnection[]> {
  const reserved = Array.from({ length: count }, () => connections.reserve()!);
  await Promise.all(reserved.map((connection) => connection.ready(never)));
  return reserved;
}

describe("the connections of the downloads", () => {
  it("are refused past the limit, and announced when one is given back", async () => {
    const connections = new DownloadConnections(undefined);
    const freed = vi.fn();
    connections.whenFreed(freed);
    const reserved = await readyConnections(connections, maximumDownloads);
    expect(connections.reserve()).toBeNull();
    expect(freed).not.toHaveBeenCalled();

    reserved[1]!.release();
    reserved[1]!.release();
    expect(freed).toHaveBeenCalledOnce();
    const next = connections.reserve();
    expect(next).not.toBeNull();
    expect(connections.reserve()).toBeNull();
    [reserved[0]!, reserved[2]!, next!].forEach((connection) => connection.release());
  });

  it("are lent out while a download cannot receive, and taken back before the queued ones", async () => {
    const connections = new DownloadConnections(undefined);
    const freed = vi.fn();
    const [stopped, ...others] = await readyConnections(connections, maximumDownloads);
    stopped!.suspend();
    const lent = connections.reserve()!;
    expect(connections.reserve()).toBeNull();

    connections.whenFreed(freed);
    const regained = stopped!.ready(never);
    lent.release();
    await regained;
    expect(freed).not.toHaveBeenCalled();
    expect(connections.reserve()).toBeNull();
    [stopped!, ...others].forEach((connection) => connection.release());
  });

  it("are counted over the tabs that show the same engine", async () => {
    const locks = fakeWebLocks();
    const oneTab = await readyConnections(new DownloadConnections(locks), 2);
    const otherTab = new DownloadConnections(locks);
    const [first] = await readyConnections(otherTab, 1);

    const waiting = otherTab.reserve()!;
    let ready = false;
    const becameReady = waiting.ready(never).then(() => { ready = true; });
    await settle();
    expect(ready).toBe(false);

    oneTab[0]!.release();
    await becameReady;
    [oneTab[1]!, first!, waiting].forEach((connection) => connection.release());
  });

  it("stop waiting for the other tabs when the download is paused, and leave the turn to the next one", async () => {
    const locks = fakeWebLocks();
    const held = await readyConnections(new DownloadConnections(locks), maximumDownloads);
    const otherTab = new DownloadConnections(locks);
    const paused = new AbortController();
    const waiting = otherTab.reserve()!;
    const stopped = waiting.ready(paused.signal);
    paused.abort();
    await expect(stopped).rejects.toMatchObject({ name: "AbortError" });
    waiting.release();

    held.forEach((connection) => connection.release());
    const after = await readyConnections(otherTab, maximumDownloads);
    after.forEach((connection) => connection.release());
  });
});
