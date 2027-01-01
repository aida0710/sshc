import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient, whenLocked, whenRequestFailed } from "../api/client";
import { hostKeyProblemCodes } from "../shell/hostKeyProblems";
import { sftpApi } from "./api";
import { localHostAlias } from "./localHost";

describe("sftpApi resumable download", () => {
  beforeEach(() => {
    apiClient.setCSRF("a".repeat(43));
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
  });

  afterEach(() => {
    apiClient.clear();
    whenLocked(null);
    whenRequestFailed(null);
    vi.restoreAllMocks();
  });

  it("asks the engine for a thumbnail by the listed revision, and no failure of one is reported", async () => {
    const diagnostic = vi.fn();
    whenRequestFailed(diagnostic);
    const fetched = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(
      JSON.stringify({ code: "sftp_preview_too_large", message: "too large" }),
      { status: 413, headers: { "Content-Type": "application/problem+json" } },
    ));
    const signal = new AbortController().signal;

    await expect(sftpApi.thumbnail({ alias: "edge", path: "/a b.png", revision: "r/1" }, signal)).rejects.toMatchObject({ code: "sftp_preview_too_large" });
    await expect(sftpApi.thumbnail({ alias: localHostAlias, path: "/a.png", revision: "r" }, signal)).rejects.toMatchObject({ code: "sftp_preview_too_large" });

    expect(fetched.mock.calls[0]?.[0]).toBe("/api/v1/sftp/edge/thumbnail?path=%2Fa%20b.png&revision=r%2F1");
    expect(fetched.mock.calls[1]?.[0]).toBe("/api/v1/sftp/local/thumbnail?path=%2Fa.png&revision=r");
    expect(diagnostic).not.toHaveBeenCalled();
  });

  it("says nothing when the periodic listing of transfers cannot reach the engine, since the next one reads it again", async () => {
    const diagnostic = vi.fn();
    whenRequestFailed(diagnostic);
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));

    await expect(sftpApi.listTransfers()).rejects.toThrow("Failed to fetch");
    expect(diagnostic).not.toHaveBeenCalled();
  });

  it("leaves a lost connection during a transfer to the list of transfers, and reports it for other changes", async () => {
    const diagnostic = vi.fn();
    whenRequestFailed(diagnostic);
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
    const upload = { alias: "mirage", id: "transfer_test01", remotePath: "/remote/file.bin" };

    await expect(sftpApi.appendUpload({ ...upload, offset: 0, total: 4, chunk: new Blob(["abcd"]), range: false })).rejects.toThrow("Failed to fetch");
    await expect(sftpApi.updateTransfer(upload.id, "reconnect")).rejects.toThrow("Failed to fetch");
    expect(diagnostic).not.toHaveBeenCalled();

    await expect(sftpApi.rename("mirage", "/a", "/b")).rejects.toThrow("Failed to fetch");
    expect(diagnostic).toHaveBeenCalledWith(expect.objectContaining({ code: "network_request_failed" }));
  });

  it("leaves directory-list connection failures to the SFTP panel", async () => {
    const diagnostic = vi.fn();
    whenRequestFailed(diagnostic);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(
      JSON.stringify({ code: "sftp_failed", message: "request rejected" }),
      { status: 502, headers: { "Content-Type": "application/problem+json" } },
    ));

    await expect(sftpApi.list("mirage", "/")).rejects.toMatchObject({ code: "sftp_failed" });
    expect(diagnostic).not.toHaveBeenCalled();
  });

  it("leaves a refused VPN route to the screen that asked, for every file-browser read", async () => {
    const diagnostic = vi.fn();
    whenRequestFailed(diagnostic);
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(
      JSON.stringify({ code: "vpn_profile_unknown", message: "request rejected" }),
      { status: 502, headers: { "Content-Type": "application/problem+json" } },
    ));
    const reads = [
      () => sftpApi.list("edge", "/"),
      () => sftpApi.search({ alias: "edge", path: "/", query: "needle" }),
      () => sftpApi.compareDirectories({ left: { alias: "edge", path: "/left" }, right: { alias: "other", path: "/right" } }),
      () => sftpApi.directoryStats("edge", "/left"),
      () => sftpApi.previewFile("edge", "/left/image.png"),
    ];
    for (const read of reads) await expect(read()).rejects.toMatchObject({ code: "vpn_profile_unknown" });
    expect(diagnostic).not.toHaveBeenCalled();
  });

  it("leaves a host key refusal to the screen that asked, which says it in the terminal's words", async () => {
    const diagnostic = vi.fn();
    whenRequestFailed(diagnostic);
    for (const code of hostKeyProblemCodes) {
      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(
        JSON.stringify({ code, message: "request rejected" }),
        { status: 502, headers: { "Content-Type": "application/problem+json" } },
      ));
      await expect(sftpApi.list("edge", "/")).rejects.toMatchObject({ code });
    }
    expect(diagnostic).not.toHaveBeenCalled();
  });

  it("answers a host key question and reads a closed question as nothing to answer", async () => {
    const diagnostic = vi.fn();
    whenRequestFailed(diagnostic);
    const attempt = { log: [], finished: false };
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify(attempt), { status: 200, headers: { "Content-Type": "application/json" } }))
      .mockResolvedValueOnce(new Response(
        JSON.stringify({ code: "sftp_no_host_key_question", message: "request rejected" }),
        { status: 409, headers: { "Content-Type": "application/problem+json" } },
      ));
    const answer = { fingerprint: "SHA256:key", accept: true };

    await expect(sftpApi.answerHostKey("edge", "6f1c2b9e-0d4a-4c1e-9a77-3b2f5d8e1a40", answer)).resolves.toEqual(attempt);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/v1/sftp/edge/connection-attempts/6f1c2b9e-0d4a-4c1e-9a77-3b2f5d8e1a40/host-key");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(init?.body as string)).toEqual(answer);
    await expect(sftpApi.answerHostKey("edge", "6f1c2b9e-0d4a-4c1e-9a77-3b2f5d8e1a40", answer)).resolves.toBeNull();
    expect(diagnostic).not.toHaveBeenCalled();
  });

  it("keeps the Problem of a refused preview and hands a locked vault to the lock screen", async () => {
    const locked = vi.fn();
    whenLocked(locked);
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(
      JSON.stringify({ code: "sftp_preview_type", message: "request rejected" }),
      { status: 415, headers: { "Content-Type": "application/problem+json" } },
    ));

    await expect(sftpApi.previewFile("edge", "/notes.txt")).rejects.toMatchObject({
      code: "sftp_preview_type",
      status: 415,
      problem: { code: "sftp_preview_type" },
    });
    expect(locked).not.toHaveBeenCalled();

    fetchMock.mockResolvedValue(new Response(
      JSON.stringify({ code: "vault_locked", message: "request rejected" }),
      { status: 423, headers: { "Content-Type": "application/problem+json" } },
    ));
    await expect(sftpApi.previewFile("edge", "/photo.png")).rejects.toMatchObject({ code: "vault_locked" });
    expect(locked).toHaveBeenCalledTimes(1);
  });

  // /api/v1/sftp/local/… はこのマシンのファイルを返すので、接続先 local のファイルとして読むと、別のマシンの中身を見せる。
  it("asks the engine for nothing of a connection named after a fixed route", async () => {
    const fetched = vi.spyOn(globalThis, "fetch");

    await expect(sftpApi.list("media")).rejects.toMatchObject({ code: "sftp_alias_reserved" });
    await expect(sftpApi.list("local", "/srv")).rejects.toMatchObject({ code: "sftp_alias_reserved" });
    await expect(sftpApi.previewFile("local", "/etc/hosts")).rejects.toMatchObject({ code: "sftp_alias_reserved" });
    await expect(sftpApi.readText("local", "/etc/hosts")).rejects.toMatchObject({ code: "sftp_alias_reserved" });
    await expect(sftpApi.saveText({ alias: "local", remotePath: "/etc/hosts", contents: "", expectedRevision: "r1" })).rejects.toMatchObject({ code: "sftp_alias_reserved" });
    expect(fetched).not.toHaveBeenCalled();
  });

  it("omits the path query when opening the remote user's initial directory", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({
      path: "/home/aida", entries: [],
    }), { status: 200, headers: { "Content-Type": "application/json" } }));

    await expect(sftpApi.list("edge")).resolves.toMatchObject({ path: "/home/aida" });
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/v1/sftp/edge/entries");
  });

  it("uses the engine-provided transfer controls as the UI contract", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({
      maxConcurrent: 2,
      clearCompletedAfterSeconds: 0,
      processingStopped: false,
      largeFileThresholdBytes: 100 << 20,
      largeFileParallelism: 4,
      largeFileChunkBytes: 32 << 20, speedLimitBytesPerSecond: 0, autoReconnect: false, maxReconnectAttempts: 0,
      jobs: [{
        id: "transfer_test01", batchId: "batch_test0001", batchName: "file.bin", batchKind: "file",
        alias: "edge", direction: "download", kind: "file", name: "file.bin", remotePath: "/file.bin",
        sourceAlias: "", sourcePath: "", operation: "", overwrite: false,
        totalBytes: 4, transferredBytes: 0, bytesPerSecond: 0, remainingSeconds: -1,
        status: "queued", allowedActions: ["pause", "cancel"], attempt: 1, reconnectAttempt: 0, reconnectAt: "", problem: "", lastModified: 0,
        expectedRevision: "", sourceFingerprint: "", downloadRevision: "", downloadParts: [],
        createdAt: "2026-08-31T00:00:00Z", updatedAt: "2026-08-31T00:00:00Z",
      }],
    }), { status: 200, headers: { "Content-Type": "application/json" } }));

    const response = await sftpApi.listTransfers();

    expect(response.jobs[0]?.allowedActions).toEqual(["pause", "cancel"]);
  });

  it("removes one retained transfer without escalating an expected cleanup failure", async () => {
    const diagnostic = vi.fn();
    whenRequestFailed(diagnostic);
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(
        JSON.stringify({ code: "sftp_failed", message: "request rejected" }),
        { status: 502, headers: { "Content-Type": "application/problem+json" } },
      ));

    await expect(sftpApi.removeTransfer("transfer_test01")).resolves.toBeUndefined();
    await expect(sftpApi.removeTransfer("transfer_test02")).rejects.toMatchObject({ code: "sftp_failed" });
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/v1/sftp/transfers/transfer_test01");
    expect(diagnostic).not.toHaveBeenCalled();
  });

  it("sends only source identity when starting an engine-owned upload", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({
      id: "transfer_test01", path: "/remote/file.bin", offset: 0, size: 4, expectedRevision: "absent",
      completedRanges: [], parallelism: 1, chunkBytes: 32 << 20,
    }), { status: 200, headers: { "Content-Type": "application/json" } }));

    await sftpApi.startUpload({
      alias: "edge", id: "transfer_test01", remotePath: "/remote/file.bin", size: 4, sourceFingerprint: `tree-sha256:${"a".repeat(64)}`,
    });

    const request = fetchMock.mock.calls[0];
    expect(request?.[0]).toBe("/api/v1/sftp/edge/uploads/transfer_test01");
    const body = request?.[1]?.body;
    expect(typeof body).toBe("string");
    expect(JSON.parse(body as string)).toEqual({
      path: "/remote/file.bin", size: 4, sourceFingerprint: `tree-sha256:${"a".repeat(64)}`,
    });
  });

  it("streams one upload range with its declared offset and length", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({
      id: "transfer_test01", path: "/remote/file.bin", offset: 6, size: 8, expectedRevision: "absent",
      completedRanges: [{ offset: 2, size: 4 }], parallelism: 2, chunkBytes: 8 << 20,
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    const chunk = new Blob(["cdef"]);

    await sftpApi.appendUpload({ alias: "edge", id: "transfer_test01", remotePath: "/remote/file.bin", offset: 2, total: 8, chunk, range: true });

    const request = fetchMock.mock.calls[0];
    expect(request?.[0]).toContain("offset=2&total=8&range=true&length=4");
    expect(request?.[1]?.body).toBe(chunk);
  });

  it("sends a sequential upload chunk without a range or length", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({
      id: "transfer_test01", path: "/remote/file.bin", offset: 6, size: 8, expectedRevision: "absent",
      completedRanges: [], parallelism: 1, chunkBytes: 8 << 20,
    }), { status: 200, headers: { "Content-Type": "application/json" } }));

    await sftpApi.appendUpload({
      alias: "edge", id: "transfer_test01", remotePath: "/remote/file.bin", offset: 2, total: 8, chunk: new Blob(["cdef"]), range: false,
    });

    expect(fetchMock.mock.calls[0]?.[0]).toMatch(/offset=2&total=8$/);
  });

  it("asks the engine to relay a file download and reads it from the first byte", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("abcdef", { status: 200, headers: { ETag: '"revision-1"' } }));

    const chunks: Uint8Array[] = [];
    let revision = "";
    const result = await sftpApi.streamDownload({ alias: "edge", jobId: "transfer_test01", remotePath: "/remote/file.bin", directory: false }, {
      onRevision: (received) => { revision = received; }, onChunk: (chunk) => { chunks.push(chunk); },
    });

    // 中継の答えは、長さを先に伝えない。
    expect(result).toEqual({ bytes: 6, total: null });
    expect(revision).toBe('"revision-1"');
    expect(new TextDecoder().decode(chunks[0])).toBe("abcdef");
    const [url, request] = fetchMock.mock.calls[0]!;
    expect(url).toContain("&relay=true");
    expect(new Headers(request?.headers).get("Range")).toBeNull();
    expect(new Headers(request?.headers).get("If-Range")).toBeNull();
  });

  it.each([
    { reason: "no permission to read the file", status: 403, code: "sftp_permission_denied", directory: false },
    { reason: "a file that is gone", status: 404, code: "sftp_not_found", directory: false },
    { reason: "a folder that cannot go into a ZIP", status: 422, code: "sftp_unsupported_entry", directory: true },
  ])("fails a download with the engine's own reason: $reason", async ({ status, code, directory }) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(
      JSON.stringify({ code, message: "request rejected" }), { status, headers: { "Content-Type": "application/problem+json" } },
    ));

    const refused = sftpApi.streamDownload({ alias: "edge", jobId: "transfer_test01", remotePath: "/remote/file.bin", directory }, {
      onChunk: () => undefined,
    });
    await expect(refused).rejects.toMatchObject({ code });
  });

  it("lets go of the connection when what arrived cannot be taken", async () => {
    const abandoned = vi.fn();
    const body = new ReadableStream<Uint8Array>({ pull: (controller) => controller.enqueue(new Uint8Array(4)), cancel: abandoned });
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(body, { status: 200, headers: { ETag: '"revision-1"' } }));

    const refused = sftpApi.streamDownload({ alias: "edge", jobId: "transfer_test01", remotePath: "/remote/file.bin", directory: false }, {
      onChunk: () => { throw new Error("sftp_conflict"); },
    });
    await expect(refused).rejects.toThrow("sftp_conflict");
    expect(abandoned).toHaveBeenCalledOnce();
  });

  it("does not ask to relay a folder archive", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("zip", { status: 200, headers: { "Content-Length": "3", ETag: '"archive-1"' } }));

    const result = await sftpApi.streamDownload({ alias: "edge", jobId: "transfer_test01", remotePath: "/remote/folder", directory: true }, {
      onChunk: () => undefined,
    });

    expect(result).toEqual({ bytes: 3, total: 3 });
    expect(fetchMock.mock.calls[0]?.[0]).not.toContain("relay");
  });
});
