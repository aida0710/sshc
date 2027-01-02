import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KnownHostsPanel } from "./KnownHostsPanel";
import { ApiError } from "../api/client";
import { LanguageProvider } from "../i18n/context";
import { toastVisibleMs } from "../ui/toastContext";
import { ToastProvider } from "../ui/ToastProvider";
import type { KnownHostCandidate, KnownHostEntry, KnownHostsApi, KnownHostsResponse } from "../api/knownHosts";

afterEach(() => {
  vi.restoreAllMocks();
});

const entry = {
  line: 2,
  digest: "a".repeat(64),
  marker: "",
  hosts: ["bastion.example.com", "203.0.113.10"],
  hashed: false,
  keyType: "ssh-ed25519",
  fingerprint: "SHA256:bytFrSjxj2qRszG8sHhWN+YO3b9vDSU3gQtMorwKpEs",
  comment: "admin@example",
};

// ssh は、@revoked の行の鍵を提示するホストへの接続を拒否し、@cert-authority の行の鍵が署名した証明書を信頼する。
const revoked = { ...entry, line: 3, digest: "c".repeat(64), marker: "@revoked", hosts: ["*.dunlin.example"] };
const authority = { ...entry, line: 4, digest: "d".repeat(64), marker: "@cert-authority", hosts: ["*.pelican.example"] };

const candidateFingerprint = "SHA256:bytFrSjxj2qRszG8sHhWN+YO3b9vDSU3gQtMorwKpEs";
const candidateKey = "AAAAC3NzaC1lZDI1NTE5AAAAIPr0nHGmQb99GXmUofxJM4BXGwGzO0jGsQFBspODbkvS";

const candidate: KnownHostCandidate = {
  host: "new.example.com",
  port: 22,
  keyType: "ssh-ed25519",
  key: candidateKey,
  fingerprint: candidateFingerprint,
  verified: false,
};

// engine の notice は英語の定数で、画面は読まない。
const engineNotice = "Engine notice that the screen does not show.";

function scanResult(...candidates: KnownHostCandidate[]) {
  return { notice: engineNotice, candidates };
}

function buildApi(overrides: Partial<KnownHostsApi> = {}): KnownHostsApi {
  return {
    knownHosts: vi.fn().mockResolvedValue({ path: "~/.ssh/known_hosts", entries: [entry] }),
    deleteKnownHosts: vi.fn().mockResolvedValue({ changed: true, transactionId: "tx-1" }),
    scanKnownHosts: vi.fn().mockResolvedValue(scanResult(candidate)),
    addKnownHost: vi.fn().mockResolvedValue({ changed: true, transactionId: "tx-2" }),
    ...overrides,
  };
}

// apiOverFile は、sshc エンジンと同じく、語に一致する行だけを返し、削除した行を次の一覧から除く。
function apiOverFile(...lines: KnownHostEntry[]): KnownHostsApi {
  let entries = lines;
  return buildApi({
    knownHosts: vi.fn(async (query: string) => ({
      path: "~/.ssh/known_hosts", entries: entries.filter((line) => line.hosts.some((host) => host.includes(query))),
    })),
    deleteKnownHosts: vi.fn(async (targets: { line: number }[]) => {
      entries = entries.filter((line) => targets.every((target) => target.line !== line.line));
      return { changed: true, transactionId: "tx-1" };
    }),
  });
}

async function openAddForm(api: KnownHostsApi) {
  render(<ToastProvider><KnownHostsPanel api={api} /></ToastProvider>);
  await userEvent.type(await screen.findByLabelText("Host to scan"), "new.example.com");
  await userEvent.click(screen.getByRole("button", { name: "Scan" }));
  const row = await screen.findByRole("row", { name: /new\.example\.com/ });
  await userEvent.click(within(row).getByRole("button", { name: "Add" }));
}

// addForm は、候補の鍵を追加する欄を返す。見出しは、説明と一緒に欄の最初の子の中にある。
function addForm(): HTMLElement {
  return screen.getByRole("heading", { name: "Add an unverified host key" }).parentElement!.parentElement!;
}

const fingerprintField = /Fingerprint verified through another channel/;
const acknowledgement = /accept the risk/;

describe("KnownHostsPanel", () => {
  it("names the file under ~/.ssh on screen and sends the engine's absolute path back with a delete", async () => {
    const absolute = "/data/data/com.github.aida0710.sshc/files/.ssh/known_hosts";
    const api = buildApi({ knownHosts: vi.fn().mockResolvedValue({ path: absolute, entries: [entry] }) });
    render(<ToastProvider><KnownHostsPanel api={api} /></ToastProvider>);

    const row = await screen.findByRole("row", { name: /bastion\.example\.com/ });
    expect(screen.getByText("~/.ssh/known_hosts", { selector: ":not(caption)" })).toBeVisible();
    expect(document.body).not.toHaveTextContent(absolute);

    await userEvent.click(within(row).getByRole("button", { name: "Delete" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Confirm delete" }));
    await waitFor(() => expect(api.deleteKnownHosts).toHaveBeenCalledWith([{ line: 2, digest: entry.digest }], absolute));
  });

  it("offers only the scan while nothing is trusted, and shows the page's usual shape once a scan answers", async () => {
    const api = buildApi({
      knownHosts: vi.fn().mockResolvedValue({ path: "~/.ssh/known_hosts", entries: [] }),
    });
    render(<ToastProvider><KnownHostsPanel api={api} /></ToastProvider>);

    await screen.findByRole("heading", { name: "No trusted host keys yet" });
    expect(screen.queryByRole("heading", { name: "Scan a host" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Search")).not.toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("Host to scan"), "new.example.com");
    await userEvent.click(screen.getByRole("button", { name: "Scan" }));

    await screen.findByRole("row", { name: /new\.example\.com/ });
    expect(screen.getByRole("heading", { name: "Scan a host" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "No trusted host keys yet" })).not.toBeInTheDocument();
  });

  it("leaves out the count of scan candidates until a scan finds one", async () => {
    render(<ToastProvider><KnownHostsPanel api={buildApi()} /></ToastProvider>);

    expect(await screen.findByText("Trusted entries", { selector: "dt" })).toBeVisible();
    expect(screen.queryByText("Scan candidates", { selector: "dt" })).toBeNull();
  });

  it("lists entries with their fingerprints", async () => {
    render(<KnownHostsPanel api={buildApi()} />);

    const row = await screen.findByRole("row", { name: /bastion\.example\.com/ });
    expect(within(row).getByText(/SHA256:bytFrSjx/)).toBeInTheDocument();
  });

  it("names the saved connections of a hashed entry, and says only that it is hashed when none is known", async () => {
    const hashed = { ...entry, hosts: ["|1|u94nmAngiqvuJf3A9CcExCUb2oE=|tDiE1i4vIaZJu8QmzSCwb54jMP4="], hashed: true, comment: "" };
    const api = buildApi({
      knownHosts: vi.fn().mockResolvedValue({
        path: "~/.ssh/known_hosts",
        entries: [{ ...hashed, aliases: ["bastion", "jump"] }, { ...hashed, line: 3, digest: "b".repeat(64), keyType: "ssh-rsa" }],
      }),
    });
    render(<KnownHostsPanel api={api} />);

    expect(await screen.findByRole("row", { name: /bastion, jump \(hashed\)/ })).toBeInTheDocument();
    const unnamed = screen.getByRole("row", { name: /ssh-rsa/ });
    expect(within(unnamed).getByText("(hashed)")).toBeInTheDocument();
    expect(screen.queryByText(/\|1\|/)).toBeNull();
  });

  it("marks a revoked key and a certificate authority, and leaves the revoked one out of the trusted count", async () => {
    render(<KnownHostsPanel api={buildApi({ knownHosts: vi.fn().mockResolvedValue({ path: "~/.ssh/known_hosts", entries: [entry, revoked, authority] }) })} />);

    expect(within(await screen.findByRole("row", { name: /\*\.dunlin\.example/ })).getByText("revoked")).toBeVisible();
    expect(within(screen.getByRole("row", { name: /\*\.pelican\.example/ })).getByText("certificate authority")).toBeVisible();
    expect(within(screen.getByRole("row", { name: /bastion\.example\.com/ })).queryByText(/revoked|authority/)).toBeNull();
    expect(screen.getByText("Trusted entries").nextSibling).toHaveTextContent("2");
  });

  it("says that deleting a revoked line lifts the revocation, and says nothing of it for other lines", async () => {
    render(<KnownHostsPanel api={buildApi({ knownHosts: vi.fn().mockResolvedValue({ path: "~/.ssh/known_hosts", entries: [entry, revoked] }) })} />);

    await userEvent.click(within(await screen.findByRole("row", { name: /\*\.dunlin\.example/ })).getByRole("button", { name: "Delete" }));
    expect(await screen.findByRole("dialog")).toHaveTextContent(/Deleting the line lifts the revocation/);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await userEvent.click(within(screen.getByRole("row", { name: /bastion\.example\.com/ })).getByRole("button", { name: "Delete" }));
    expect(await screen.findByRole("dialog")).not.toHaveTextContent(/revo/);
  });

  it("keeps the listing of the latest query when an earlier search answers last", async () => {
    const path = "~/.ssh/known_hosts";
    const web0 = { ...entry, line: 3, hosts: ["web0.example.com"] };
    const web01 = { ...entry, line: 4, hosts: ["web01.example.com"] };
    let answerWeb0: (listing: KnownHostsResponse) => void = () => undefined;
    const knownHosts = vi.fn((query: string): Promise<KnownHostsResponse> => {
      if (query === "web0") return new Promise((resolve) => { answerWeb0 = resolve; });
      if (query === "web01") return Promise.resolve({ path, entries: [web01] });
      return Promise.resolve({ path, entries: [entry] });
    });
    render(<KnownHostsPanel api={buildApi({ knownHosts })} />);
    await screen.findByRole("row", { name: /bastion\.example\.com/ });

    await userEvent.type(screen.getByLabelText("Search"), "web01");
    await screen.findByRole("row", { name: /web01\.example\.com/ });
    await act(async () => answerWeb0({ path, entries: [web0] }));

    expect(screen.getByRole("row", { name: /web01\.example\.com/ })).toBeInTheDocument();
    expect(screen.queryByRole("row", { name: /web0\.example\.com/ })).toBeNull();
  });

  it("keeps the search box and says that nothing matches when a search finds no key", async () => {
    render(<KnownHostsPanel api={apiOverFile(entry, authority)} />);
    const search = await screen.findByLabelText("Search");

    await userEvent.type(search, "no-such-host");

    expect(await screen.findByText("No host key matches the search.")).toBeVisible();
    expect(search).toBeVisible();
    expect(search).toHaveValue("no-such-host");
    expect(screen.queryByRole("heading", { name: "No trusted host keys yet" })).toBeNull();

    await userEvent.clear(search);
    expect(await screen.findByRole("row", { name: /bastion\.example\.com/ })).toBeVisible();
    expect(screen.queryByText("No host key matches the search.")).toBeNull();
  });

  it("counts the whole file while a search narrows the list, also after a key found by it is deleted", async () => {
    const hashed = { ...entry, line: 5, digest: "e".repeat(64), hosts: ["|1|salt|hash"], hashed: true };
    render(<ToastProvider><KnownHostsPanel api={apiOverFile(entry, authority, hashed)} /></ToastProvider>);
    await screen.findByRole("row", { name: /bastion\.example\.com/ });

    await userEvent.type(screen.getByLabelText("Search"), "pelican");
    await waitFor(() => expect(screen.queryByRole("row", { name: /bastion\.example\.com/ })).toBeNull());
    expect(screen.getByText("Trusted entries").nextSibling).toHaveTextContent("3");
    expect(screen.getByText("Hashed hosts").nextSibling).toHaveTextContent("1");

    await userEvent.click(within(screen.getByRole("row", { name: /pelican/ })).getByRole("button", { name: "Delete" }));
    await userEvent.click(await screen.findByRole("button", { name: "Confirm delete" }));

    expect(await screen.findByText("No host key matches the search.")).toBeVisible();
    expect(screen.getByText("Trusted entries").nextSibling).toHaveTextContent("2");
  });

  it("sorts trusted entries from every data-column header", async () => {
    const alpha = {
      ...entry,
      line: 3,
      digest: "b".repeat(64),
      hosts: ["alpha.example.com"],
      keyType: "ecdsa-sha2-nistp256",
      fingerprint: "SHA256:alpha",
    };
    const api = buildApi({
      knownHosts: vi.fn().mockResolvedValue({ path: "~/.ssh/known_hosts", entries: [entry, alpha] }),
    });
    render(<KnownHostsPanel api={api} />);

    const table = await screen.findByRole("table", { name: "~/.ssh/known_hosts" });
    expect(within(table).getAllByRole("row")[1]).toHaveTextContent("alpha.example.com");
    await userEvent.click(within(table).getByRole("button", { name: /Host.*sort descending/ }));
    expect(within(table).getAllByRole("row")[1]).toHaveTextContent("bastion.example.com");
    await userEvent.click(within(table).getByRole("button", { name: /Key type.*sort ascending/ }));
    expect(within(table).getAllByRole("row")[1]).toHaveTextContent("ecdsa-sha2-nistp256");
    await userEvent.click(within(table).getByRole("button", { name: /Fingerprint.*sort ascending/ }));
    expect(within(table).getAllByRole("row")[1]).toHaveTextContent("SHA256:alpha");
  });

  it("confirms before deleting and sends the digest of the line that was shown", async () => {
    const api = buildApi();
    render(<KnownHostsPanel api={api} />);

    const row = await screen.findByRole("row", { name: /bastion\.example\.com/ });
    await userEvent.click(within(row).getByRole("button", { name: "Delete" }));
    expect(api.deleteKnownHosts).not.toHaveBeenCalled();

    await userEvent.click(await screen.findByRole("button", { name: "Confirm delete" }));
    await waitFor(() =>
      expect(api.deleteKnownHosts).toHaveBeenCalledWith([{ line: 2, digest: "a".repeat(64) }], "~/.ssh/known_hosts"),
    );
  });

  it("names the host whose key is about to be deleted, and says when a hashed name hides it", async () => {
    const hashed = { ...entry, line: 5, digest: "e".repeat(64), hosts: ["|1|salt|hash"], hashed: true, keyType: "ssh-rsa" };
    const known = { ...hashed, line: 6, digest: "f".repeat(64), keyType: "ecdsa-sha2-nistp256", aliases: ["bastion"] };
    render(<KnownHostsPanel api={buildApi({ knownHosts: vi.fn().mockResolvedValue({ path: "~/.ssh/known_hosts", entries: [entry, hashed, known] }) })} />);
    const confirmationFor = async (row: RegExp) => {
      await userEvent.click(within(await screen.findByRole("row", { name: row })).getByRole("button", { name: "Delete" }));
      const said = (await screen.findByRole("dialog")).textContent;
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
      return said;
    };

    expect(await confirmationFor(/ssh-ed25519/)).toContain(`Remove the key for bastion.example.com, 203.0.113.10 (line 2, ${entry.fingerprint})?`);
    expect(await confirmationFor(/ecdsa/)).toContain("Remove the key for bastion (hashed) (line 6,");
    const unnamed = await confirmationFor(/ssh-rsa/);
    expect(unnamed).toContain("Remove the key on line 5");
    expect(unnamed).toContain("The host name is hashed, so sshc cannot tell which host this key is for.");
  });

  it("warns in the screen's language that a scan does not prove the host's identity", async () => {
    render(<LanguageProvider initial="ja"><KnownHostsPanel api={buildApi()} /></LanguageProvider>);

    await userEvent.type(await screen.findByLabelText("スキャンするホスト"), "new.example.com");
    await userEvent.click(screen.getByRole("button", { name: "スキャン" }));

    expect(await screen.findByText(/ホストの身元は証明されません/)).toBeInTheDocument();
    expect(screen.queryByText(engineNotice)).not.toBeInTheDocument();
  });

  it("marks every scanned key unverified and refuses to call it trusted", async () => {
    const api = buildApi();
    render(<KnownHostsPanel api={api} />);

    await userEvent.type(await screen.findByLabelText("Host to scan"), "new.example.com");
    await userEvent.click(screen.getByRole("button", { name: "Scan" }));

    expect(await screen.findByText(/does not prove who the host is/)).toBeInTheDocument();
    const candidate = await screen.findByRole("row", { name: /new\.example\.com/ });
    expect(within(candidate).getByText("unverified")).toBeInTheDocument();
    expect(within(candidate).queryByText("verified")).not.toBeInTheDocument();
  });

  it("never labels a scanned key verified, even when the response claims it is", async () => {
    const api = buildApi({
      scanKnownHosts: vi.fn().mockResolvedValue(scanResult({ ...candidate, verified: true })),
    });
    render(<KnownHostsPanel api={api} />);

    await userEvent.type(await screen.findByLabelText("Host to scan"), "new.example.com");
    await userEvent.click(screen.getByRole("button", { name: "Scan" }));

    const row = await screen.findByRole("row", { name: /new\.example\.com/ });
    expect(within(row).getByText("unverified")).toBeInTheDocument();
    expect(within(row).queryByText("verified")).not.toBeInTheDocument();
    expect(within(row).queryByText(/trusted/i)).not.toBeInTheDocument();
  });

  it("keeps the add control unavailable until a fingerprint is typed or the risk is acknowledged", async () => {
    const api = buildApi();
    await openAddForm(api);

    const add = screen.getByRole("button", { name: "Add to known_hosts" });
    expect(add).toBeDisabled();

    await userEvent.type(screen.getByLabelText(fingerprintField), candidateFingerprint);
    expect(add).toBeEnabled();

    await userEvent.clear(screen.getByLabelText(fingerprintField));
    expect(add).toBeDisabled();

    await userEvent.click(screen.getByLabelText(acknowledgement));
    expect(add).toBeEnabled();
    expect(api.addKnownHost).not.toHaveBeenCalled();
  });

  it("未検証のホスト鍵を追加する確認では、追加するボタンを、キャンセルより右に置く", async () => {
    await openAddForm(buildApi());

    const buttons = screen.getByRole("button", { name: "Add to known_hosts" }).parentElement!;
    expect(within(buttons).getAllByRole("button").map((button) => button.textContent)).toEqual(["Cancel", "Add to known_hosts"]);
  });

  it("refuses a typed fingerprint that does not match the candidate and shows the mismatch", async () => {
    const api = buildApi();
    await openAddForm(api);

    await userEvent.type(screen.getByLabelText(fingerprintField), "SHA256:notTheKeyThatWasScanned");
    await userEvent.click(screen.getByRole("button", { name: "Add to known_hosts" }));

    expect(api.addKnownHost).not.toHaveBeenCalled();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("does not match");
    expect(alert).toHaveTextContent("SHA256:notTheKeyThatWasScanned");
    expect(alert).toHaveTextContent(candidateFingerprint);
  });

  it("shows the mismatch inside the form that was sent, until the fingerprint is changed", async () => {
    await openAddForm(buildApi());

    await userEvent.type(screen.getByLabelText(fingerprintField), "SHA256:notTheKeyThatWasScanned");
    await userEvent.click(screen.getByRole("button", { name: "Add to known_hosts" }));
    expect(addForm()).toContainElement(await screen.findByRole("alert"));

    await userEvent.type(screen.getByLabelText(fingerprintField), "x");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps the form and what was entered when the key could not be added, so it can be tried again", async () => {
    const api = buildApi({ addKnownHost: vi.fn().mockRejectedValue(new ApiError("workspace_busy", 409, null)) });
    await openAddForm(api);

    await userEvent.click(screen.getByLabelText(acknowledgement));
    await userEvent.click(screen.getByRole("button", { name: "Add to known_hosts" }));

    expect(addForm()).toContainElement(await screen.findByRole("alert"));
    expect(screen.getByLabelText(acknowledgement)).toBeChecked();
    await waitFor(() => expect(screen.getByRole("button", { name: "Add to known_hosts" })).toBeEnabled());

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("sends the typed fingerprint rather than an acknowledgement when the key was proven", async () => {
    const api = buildApi();
    await openAddForm(api);

    await userEvent.type(screen.getByLabelText(fingerprintField), `  ${candidateFingerprint}  `);
    await userEvent.click(screen.getByRole("button", { name: "Add to known_hosts" }));

    await waitFor(() =>
      expect(api.addKnownHost).toHaveBeenCalledWith(
        { host: "new.example.com", port: 22, keyType: "ssh-ed25519", key: candidateKey },
        candidateFingerprint,
        false,
      ),
    );
    expect(await screen.findByText("Added new.example.com.")).toBeInTheDocument();
  });

  it("says that a key was already in known_hosts instead of saying it was added", async () => {
    await openAddForm(buildApi({ addKnownHost: vi.fn().mockResolvedValue({ changed: false, transactionId: "" }) }));

    await userEvent.click(screen.getByLabelText(acknowledgement));
    await userEvent.click(screen.getByRole("button", { name: "Add to known_hosts" }));

    expect(await screen.findByText("This key for new.example.com is already in known_hosts. Nothing was changed.")).toBeVisible();
    expect(screen.queryByText(/^Added/)).toBeNull();
  });

  it("adds an unverified key only on an explicit acknowledgement and forgets it afterwards", async () => {
    const api = buildApi();
    await openAddForm(api);

    await userEvent.click(screen.getByLabelText(acknowledgement));
    await userEvent.click(screen.getByRole("button", { name: "Add to known_hosts" }));

    await waitFor(() =>
      expect(api.addKnownHost).toHaveBeenCalledWith(
        { host: "new.example.com", port: 22, keyType: "ssh-ed25519", key: candidateKey },
        "",
        true,
      ),
    );
    const row = await screen.findByRole("row", { name: /new\.example\.com/ });
    await userEvent.click(within(row).getByRole("button", { name: "Add" }));
    expect(screen.getByLabelText(acknowledgement)).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Add to known_hosts" })).toBeDisabled();
  });

  it("does not carry a fingerprint typed for one key over to another", async () => {
    const other: KnownHostCandidate = {
      ...candidate,
      host: "other.example.com",
      keyType: "ssh-rsa",
      key: "AAAAB3NzaC1yc2EAAAADAQABAAAAgQDother",
      fingerprint: "SHA256:aDifferentKeyEntirely",
    };
    const api = buildApi({ scanKnownHosts: vi.fn().mockResolvedValue(scanResult(candidate, other)) });
    await openAddForm(api);

    await userEvent.type(screen.getByLabelText(fingerprintField), candidateFingerprint);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    const otherRow = await screen.findByRole("row", { name: /aDifferentKeyEntirely/ });
    await userEvent.click(within(otherRow).getByRole("button", { name: "Add" }));

    expect(screen.getByLabelText(fingerprintField)).toHaveValue("");
    expect(screen.getByRole("button", { name: "Add to known_hosts" })).toBeDisabled();
  });

  it("says the key could not be added when the add endpoint refuses, without its internal code, and stores nothing", async () => {
    const frameworkGlobals = ["IS_REACT_ACT_ENVIRONMENT"];
    const globalsBefore = Object.keys(window);
    const api = buildApi({
      addKnownHost: vi.fn().mockRejectedValue(
        new ApiError("unverified_candidate", 409, {
          code: "unverified_candidate",
          message: "a scanned key needs a matching fingerprint or an explicit acknowledgement",
        }),
      ),
    });
    await openAddForm(api);

    await userEvent.click(screen.getByLabelText(acknowledgement));
    await userEvent.click(screen.getByRole("button", { name: "Add to known_hosts" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The key could not be added.");
    expect(alert).not.toHaveTextContent("unverified_candidate");
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
    const added = Object.keys(window).filter(
      (key) => !globalsBefore.includes(key) && !frameworkGlobals.includes(key),
    );
    expect(added).toEqual([]);
  });

  it("says the entry was removed for a moment, without leaving the result on the screen", async () => {
    const api = buildApi();
    render(<ToastProvider><KnownHostsPanel api={api} /></ToastProvider>);

    const row = await screen.findByRole("row", { name: /bastion\.example\.com/ });
    await userEvent.click(within(row).getByRole("button", { name: "Delete" }));
    await userEvent.click(await screen.findByRole("button", { name: "Confirm delete" }));

    expect(await screen.findByText("Removed one entry.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("Removed one entry.")).not.toBeInTheDocument(), { timeout: toastVisibleMs + 1000 });
  });

  it("reports a refused deletion without claiming the entry was removed", async () => {
    const api = buildApi({
      deleteKnownHosts: vi.fn().mockRejectedValue(new Error("api_mutation_failed")),
    });
    render(<KnownHostsPanel api={api} />);

    const row = await screen.findByRole("row", { name: /bastion\.example\.com/ });
    await userEvent.click(within(row).getByRole("button", { name: "Delete" }));
    await userEvent.click(await screen.findByRole("button", { name: "Confirm delete" }));

    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(/could not/i);
    expect(within(dialog).getByRole("button", { name: "Confirm delete" })).toBeEnabled();
  });

  it("sends one deletion however often confirm is pressed while it is pending", async () => {
    const deleteKnownHosts = vi.fn(() => new Promise<never>(() => undefined));
    render(<KnownHostsPanel api={buildApi({ deleteKnownHosts })} />);

    const row = await screen.findByRole("row", { name: /bastion\.example\.com/ });
    await userEvent.click(within(row).getByRole("button", { name: "Delete" }));
    const confirm = await screen.findByRole("button", { name: "Confirm delete" });
    await userEvent.click(confirm);
    await userEvent.click(confirm);

    expect(deleteKnownHosts).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveAttribute("aria-disabled", "true");
  });

  it("says the file is loading instead of counting zero entries before the first listing arrives", async () => {
    let answer: (listing: KnownHostsResponse) => void = () => undefined;
    const knownHosts = vi.fn(() => new Promise<KnownHostsResponse>((resolve) => {
      answer = resolve;
    }));
    render(<KnownHostsPanel api={buildApi({ knownHosts })} />);

    expect(screen.getByRole("status")).toHaveTextContent("Loading known_hosts");
    expect(screen.queryByText("Trusted entries")).not.toBeInTheDocument();
    await act(async () => answer({ path: "~/.ssh/known_hosts", entries: [entry] }));
    expect(await screen.findByRole("row", { name: /bastion\.example\.com/ })).toBeInTheDocument();
    expect(screen.getByText("Trusted entries").nextSibling).toHaveTextContent("1");
  });

  it("shows no counts for a known_hosts it could not read", async () => {
    render(<KnownHostsPanel api={buildApi({ knownHosts: vi.fn().mockRejectedValue(new Error("unreadable")) })} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("The known_hosts file could not be read.");
    expect(screen.queryByText("Trusted entries")).not.toBeInTheDocument();
  });

  it("keeps the scan form on screen while scanning after the file could not be read", async () => {
    const user = userEvent.setup();
    const scanKnownHosts = vi.fn(() => new Promise<ReturnType<typeof scanResult>>(() => undefined));
    render(<KnownHostsPanel api={buildApi({ knownHosts: vi.fn().mockRejectedValue(new Error("unreadable")), scanKnownHosts })} />);

    const host = await screen.findByLabelText("Host to scan");
    await user.type(host, "new.example.com");
    await user.click(screen.getByRole("button", { name: "Scan" }));

    expect(host).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Scanning…" })).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText("Loading known_hosts…")).not.toBeInTheDocument();
  });

  it("shows the scan working until the host answers and scans once", async () => {
    const user = userEvent.setup();
    let answer: () => void = () => undefined;
    const scanKnownHosts = vi.fn(() => new Promise<ReturnType<typeof scanResult>>((resolve) => {
      answer = () => resolve(scanResult(candidate));
    }));
    render(<KnownHostsPanel api={buildApi({ scanKnownHosts })} />);

    await user.type(await screen.findByLabelText("Host to scan"), "new.example.com");
    const scan = screen.getByRole("button", { name: "Scan" });
    await user.click(scan);

    expect(scan).toHaveAttribute("aria-busy", "true");
    await user.click(scan);
    expect(scanKnownHosts).toHaveBeenCalledTimes(1);
    await act(async () => answer());
    expect(await screen.findByRole("row", { name: /new\.example\.com/ })).toBeInTheDocument();
    expect(scan).not.toHaveAttribute("aria-busy");
  });

  it("shows adding to known_hosts working and holds the form until the file is written", async () => {
    const user = userEvent.setup();
    let answer: () => void = () => undefined;
    const addKnownHost = vi.fn(() => new Promise<{ changed: boolean; transactionId: string }>((resolve) => {
      answer = () => resolve({ changed: true, transactionId: "tx-2" });
    }));
    const api = buildApi({ addKnownHost });
    await openAddForm(api);

    await user.click(screen.getByLabelText(acknowledgement));
    const add = screen.getByRole("button", { name: "Add to known_hosts" });
    await user.click(add);

    expect(add).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    await user.click(add);
    expect(addKnownHost).toHaveBeenCalledTimes(1);
    await act(async () => answer());
    expect(await screen.findByText(/Added new\.example\.com/)).toBeInTheDocument();
  });

  it("says a symlinked known_hosts is why it cannot be listed and that ssh can add a host", async () => {
    const symlinked = new ApiError("known_hosts_symlink", 403, {
      code: "known_hosts_symlink",
      message: "known_hosts_symlink",
    });
    const api = buildApi({ knownHosts: vi.fn().mockRejectedValue(symlinked) });
    render(<KnownHostsPanel api={api} />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("~/.ssh/known_hosts is a symbolic link");
    expect(alert).toHaveTextContent("connect to the host once with ssh");
  });

  it("gives the same reason when a key cannot be added to a symlinked known_hosts", async () => {
    const symlinked = new ApiError("known_hosts_symlink", 403, {
      code: "known_hosts_symlink",
      message: "known_hosts_symlink",
    });
    const api = buildApi({ addKnownHost: vi.fn().mockRejectedValue(symlinked) });
    await openAddForm(api);

    await userEvent.click(screen.getByLabelText(acknowledgement));
    await userEvent.click(screen.getByRole("button", { name: "Add to known_hosts" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("~/.ssh/known_hosts is a symbolic link");
    expect(alert).not.toHaveTextContent("known_hosts_symlink");
  });

  it("says once that known_hosts is a symbolic link when it can be neither listed nor added to", async () => {
    const symlinked = new ApiError("known_hosts_symlink", 403, null);
    await openAddForm(buildApi({
      knownHosts: vi.fn().mockRejectedValue(symlinked),
      addKnownHost: vi.fn().mockRejectedValue(symlinked),
    }));

    await userEvent.click(screen.getByLabelText(acknowledgement));
    await userEvent.click(screen.getByRole("button", { name: "Add to known_hosts" }));

    await waitFor(() => expect(addForm()).toContainElement(screen.getByRole("alert")));
  });
});

describe("what can be scanned", () => {
  async function scanFor(api: KnownHostsApi, typed: string) {
    render(<ToastProvider><KnownHostsPanel api={api} /></ToastProvider>);
    const host = await screen.findByLabelText("Host to scan");
    // 「[」は userEvent がキーの名前の始まりとして読むので、重ねて書く。
    if (typed !== "") await userEvent.type(host, typed.replaceAll("[", "[["));
    await userEvent.click(screen.getByRole("button", { name: "Scan" }));
    return host;
  }

  it.each([
    ["r100", "r100", 22],
    ["  r100:2222 ", "r100", 2222],
    ["203.0.113.10:2222", "203.0.113.10", 2222],
    ["2001:db8::1", "2001:db8::1", 22],
    ["[2001:db8::1]:2222", "2001:db8::1", 2222],
  ])("scans %s", async (typed, host, port) => {
    const api = buildApi();
    await scanFor(api, typed);

    expect(api.scanKnownHosts).toHaveBeenCalledWith(host, port);
  });

  it.each([
    { place: "above the listing", entries: [entry] },
    { place: "while nothing is trusted yet", entries: [] },
  ])("scans the typed host on Enter in the field $place", async ({ entries }) => {
    const api = buildApi({ knownHosts: vi.fn().mockResolvedValue({ path: "~/.ssh/known_hosts", entries }) });
    render(<ToastProvider><KnownHostsPanel api={api} /></ToastProvider>);

    await userEvent.type(await screen.findByLabelText("Host to scan"), "r100:2222{Enter}");

    expect(api.scanKnownHosts).toHaveBeenCalledWith("r100", 2222);
    expect(await screen.findByRole("row", { name: /new\.example\.com/ })).toBeVisible();
  });

  it.each([
    ["", "Enter a host to scan."],
    ["東京", /This host name cannot be used/],
    ["pelican@r100", /This host name cannot be used/],
    ["r100:99999", /Port must be a whole number from 1 to 65535/],
    ["r100:", /Port must be a whole number from 1 to 65535/],
  ])("says at the field what is wrong with %j and does not scan it", async (typed, message) => {
    const api = buildApi();
    const host = await scanFor(api, typed);

    expect(host).toHaveAccessibleDescription(message);
    expect(host).toBeInvalid();
    expect(api.scanKnownHosts).not.toHaveBeenCalled();

    await userEvent.type(host, "1");
    expect(host).not.toBeInvalid();
  });

  it("shows the port of a scanned key and adds the key under the port that was scanned", async () => {
    const api = buildApi({ scanKnownHosts: vi.fn().mockResolvedValue(scanResult({ ...candidate, host: "r100", port: 2222 })) });
    const host = await scanFor(api, "r100:2222");

    await userEvent.click(within(await screen.findByRole("row", { name: /\[r100\]:2222/ })).getByRole("button", { name: "Add" }));
    expect(screen.getByText(/presented when connecting to \[r100\]:2222/)).toBeVisible();
    await userEvent.clear(host);
    await userEvent.type(host, "mirage");
    await userEvent.click(screen.getByLabelText(acknowledgement));
    await userEvent.click(screen.getByRole("button", { name: "Add to known_hosts" }));

    await waitFor(() => expect(api.addKnownHost).toHaveBeenCalledWith(
      { host: "r100", port: 2222, keyType: "ssh-ed25519", key: candidateKey }, "", true,
    ));
    expect(await screen.findByText("Added [r100]:2222.")).toBeInTheDocument();
  });

  it.each([
    ["connect_refused", /The connection was refused/],
    ["connect_timed_out", /does not answer/],
    ["connect_host_not_found", /This host name has no IP address/],
    ["connect_no_network", /This host name has no IP address, or the network cannot be reached\. Check the host name and/],
    ["connect_host_unreachable", /cannot be reached/],
    ["connect_closed", /closed the connection/],
    ["connect_closed_before_greeting", /closed before an SSH server answered/],
    ["unsafe_hostname", /This host name cannot be used/],
  ])("says which host could not be scanned and why for %s", async (code, reason) => {
    const refused = new ApiError(code, 422, { code, message: "request rejected" });
    await scanFor(buildApi({ scanKnownHosts: vi.fn().mockRejectedValue(refused) }), "r100:2222");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("r100:2222 could not be scanned.");
    expect(alert).toHaveTextContent(reason);
  });

  it("takes down the failure of the last scan when the next host is refused at the field", async () => {
    const refused = new ApiError("connect_refused", 422, { code: "connect_refused", message: "request rejected" });
    const host = await scanFor(buildApi({ scanKnownHosts: vi.fn().mockRejectedValue(refused) }), "mirage");
    expect(await screen.findByRole("alert")).toHaveTextContent("mirage could not be scanned.");

    await userEvent.clear(host);
    await userEvent.type(host, "r100:99999");
    await userEvent.click(screen.getByRole("button", { name: "Scan" }));

    expect(host).toBeInvalid();
    expect(screen.queryByText(/mirage could not be scanned/)).toBeNull();
  });

  it("says only that the host could not be scanned when the reason is not known", async () => {
    const refused = new ApiError("host_keys_not_collected", 422, { code: "host_keys_not_collected", message: "request rejected" });
    await scanFor(buildApi({ scanKnownHosts: vi.fn().mockRejectedValue(refused) }), "r100");

    expect((await screen.findByRole("alert")).textContent).toBe("r100 could not be scanned.");
  });
});

describe("where the scan control sits", () => {
  it("puts the host to scan above the search box and the listing", async () => {
    render(<KnownHostsPanel api={buildApi()} />);
    await screen.findByRole("row", { name: /bastion\.example\.com/ });

    const scan = screen.getByLabelText("Host to scan");
    const search = screen.getByLabelText("Search");
    const listing = screen.getByRole("table", { name: "~/.ssh/known_hosts" });

    expect(scan.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(scan.compareDocumentPosition(listing) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("keeps the scanned candidates with the control that asked for them", async () => {
    const user = userEvent.setup();
    render(<KnownHostsPanel api={buildApi()} />);
    await screen.findByRole("row", { name: /bastion\.example\.com/ });

    await user.type(screen.getByLabelText("Host to scan"), "nas.example.com");
    await user.click(screen.getByRole("button", { name: "Scan" }));

    const candidates = await screen.findByRole("table", { name: "Scan candidates" });
    const search = screen.getByLabelText("Search");
    expect(candidates.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("KnownHostsPanel on a narrow screen", () => {
  beforeEach(() => {
    vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
      matches: query === "(max-width: 639px)",
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("marks a revoked key and a certificate authority in their rows", async () => {
    render(<KnownHostsPanel api={buildApi({ knownHosts: vi.fn().mockResolvedValue({ path: "~/.ssh/known_hosts", entries: [revoked, authority] }) })} />);

    expect(within(await screen.findByRole("button", { name: /^\*\.dunlin\.example/ })).getByText("revoked")).toBeVisible();
    expect(within(screen.getByRole("button", { name: /^\*\.pelican\.example/ })).getByText("certificate authority")).toBeVisible();
  });

  it("shows each key as two lines, opens it whole on a tap and deletes it from its menu", async () => {
    const api = buildApi();
    render(<ToastProvider><KnownHostsPanel api={api} /></ToastProvider>);

    const row = await screen.findByRole("button", { name: /^bastion\.example\.com, 203\.0\.113\.10\s?ssh-ed25519/ });
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(row).toHaveTextContent(/ssh-ed25519.*SHA256:bytFrSjx/);
    expect(row).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(row);
    expect(row).toHaveAttribute("aria-expanded", "true");

    await userEvent.click(screen.getByRole("button", { name: "Actions for bastion.example.com, 203.0.113.10" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Confirm delete" }));
    await waitFor(() => expect(api.deleteKnownHosts).toHaveBeenCalledWith([{ line: 2, digest: entry.digest }], "~/.ssh/known_hosts"));
  });
});
