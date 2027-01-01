import { describe, expect, it, vi } from "vitest";
import type { KeyItem, RelocateKeyResponse } from "./api";
import {
  filesMovedWithKey,
  folderRows,
  includeKeyPairContext,
  itemsInFolder,
  keyItemGroups,
  keyListPath,
  moveInto,
  openFolderOf,
  sameFolder,
  shownItems,
  type Folder,
} from "./organizer";

function item(relativePath: string, id = relativePath): KeyItem {
  return {
    id,
    relativePath,
    kind: "private_key",
    container: "OPENSSH PRIVATE KEY",
    algorithm: "ed25519",
    keyType: "ssh-ed25519",
    bits: 256,
    encrypted: true,
    fingerprint: "SHA256:" + id,
    comment: "",
    permission: "0600",
    permissionRisk: false,
    references: [],
    notes: [],
  };
}

function relocated(overrides: Partial<RelocateKeyResponse> = {}): RelocateKeyResponse {
  return {
    id: "",
    relativePath: "",
    group: "",
    files: [],
    references: [],
    skipped: [],
    notes: [],
    blockers: [],
    transactionId: "t",
    ...overrides,
  };
}

describe("folderRows", () => {
  it("counts what is directly inside each folder", () => {
    const items = [
      item("keys/work/id_a"),
      item("keys/work/id_b"),
      item("keys/work/ci/id_c"),
      item("id_loose"),
    ];

    const rows = folderRows(items, ["work", "work/ci", "empty"], 3);

    expect(rows.map((row) => [row.folder.kind === "group" ? row.folder.name : row.folder.kind, row.count])).toEqual([
      ["all", 4],
      ["empty", 0],
      ["work", 2],
      ["work/ci", 1],
      ["ungrouped", 1],
      ["trash", 3],
    ]);
  });

  it("lists numbered groups by their number", () => {
    const names = folderRows([], ["rack-10", "rack-2"], 0).flatMap((row) => row.folder.kind === "group" ? [row.folder.name] : []);

    expect(names).toEqual(["rack-2", "rack-10"]);
  });

  it("counts a key with its public key and certificate as the one row the table shows", () => {
    const privateKey = item("id_work");
    const publicKey = { ...item("id_work.pub"), kind: "public_key", fingerprint: privateKey.fingerprint };
    const certificate = {
      ...item("id_work-cert.pub"),
      kind: "certificate",
      fingerprint: "SHA256:certificate",
      certificate: {
        keyId: "aida", principals: ["aida"], validBefore: 0, neverExpires: true,
        signedKeyType: "ssh-ed25519", signedKeyFingerprint: privateKey.fingerprint,
      },
    };

    const rows = folderRows([privateKey, publicKey, certificate], [], 0);

    expect(rows.find((row) => row.folder.kind === "all")?.count).toBe(1);
  });

  it("puts a parent before its children and reports the depth", () => {
    const rows = folderRows([], ["b", "a/deep", "a"], 0);
    const groups = rows.filter((row) => row.folder.kind === "group");

    expect(groups.map((row) => (row.folder.kind === "group" ? row.folder.name : ""))).toEqual(["a", "a/deep", "b"]);
    expect(groups.map((row) => row.depth)).toEqual([1, 2, 1]);
  });

  it("lists a folder that is not a declared group while it holds a key, and takes no keys into it", () => {
    const rows = folderRows([item("keys/pelican/id_a"), item("keys/work/id_b")], ["work"], 0);

    expect(rows.filter((row) => row.folder.kind === "group")).toEqual([
      { folder: { kind: "group", name: "pelican" }, count: 1, depth: 1, moveTarget: null },
      { folder: { kind: "group", name: "work" }, count: 1, depth: 1, moveTarget: { kind: "group", name: "work" } },
    ]);
    expect(rows.find((row) => row.folder.kind === "ungrouped")?.count).toBe(0);
  });
});

describe("openFolderOf", () => {
  it("keeps the chosen folder while it is listed", () => {
    const rows = folderRows([item("keys/pelican/id_a")], [], 0);

    expect(openFolderOf(rows, { kind: "group", name: "pelican" })).toEqual({ kind: "group", name: "pelican" });
  });

  it("goes back to every key once the last key has left a folder that is not a declared group", () => {
    const rows = folderRows([item("id_a")], [], 0);

    expect(openFolderOf(rows, { kind: "group", name: "pelican" })).toEqual({ kind: "all" });
  });
});

describe("itemsInFolder", () => {
  const items = [item("keys/work/id_a"), item("keys/work/ci/id_b"), item("id_loose")];

  it("shows every key under all", () => {
    expect(itemsInFolder(items, { kind: "all" })).toHaveLength(3);
  });

  it("shows only the keys directly inside a group", () => {
    const inside = itemsInFolder(items, { kind: "group", name: "work" });
    expect(inside.map((found) => found.relativePath)).toEqual(["keys/work/id_a"]);
  });

  it("shows the keys that belong to no group", () => {
    const inside = itemsInFolder(items, { kind: "ungrouped" });
    expect(inside.map((found) => found.relativePath)).toEqual(["id_loose"]);
  });
});

describe("sameFolder", () => {
  it("tells the folders apart", () => {
    const cases: [Folder, Folder, boolean][] = [
      [{ kind: "all" }, { kind: "all" }, true],
      [{ kind: "ungrouped" }, { kind: "all" }, false],
      [{ kind: "group", name: "a" }, { kind: "group", name: "a" }, true],
      [{ kind: "group", name: "a" }, { kind: "group", name: "b" }, false],
    ];
    for (const [left, right, want] of cases) {
      expect(sameFolder(left, right)).toBe(want);
    }
  });
});

describe("moveInto", () => {
  it("moves what it can and names what it could not", async () => {
    const relocate = vi.fn(async (id: string) =>
      id === "keys/work/id_b"
        ? relocated({ blockers: ["Include glob would read the destination as configuration"] })
        : relocated(),
    );

    const outcome = await moveInto(relocate, [item("keys/work/id_a"), item("keys/work/id_b"), item("keys/work/id_c")], {
      kind: "group",
      name: "personal",
    });

    expect(relocate).toHaveBeenCalledTimes(3);
    expect(outcome.moved).toEqual(["keys/work/id_a", "keys/work/id_c"]);
    expect(outcome.blocked).toEqual([
      { path: "keys/work/id_b", blockers: ["Include glob would read the destination as configuration"] },
    ]);
    expect(outcome.failed).toEqual([]);
  });

  it("keeps going when one call fails outright", async () => {
    const refusal = new Error("network");
    const relocate = vi.fn(async (id: string) => {
      if (id === "keys/work/id_a") throw refusal;
      return relocated();
    });

    const outcome = await moveInto(relocate, [item("keys/work/id_a"), item("keys/work/id_b")], {
      kind: "group",
      name: "personal",
    });

    expect(outcome.failed).toEqual([{ path: "keys/work/id_a", error: refusal }]);
    expect(outcome.moved).toEqual(["keys/work/id_b"]);
  });

  it("leaves a key that is already there alone", async () => {
    const relocate = vi.fn(async () => relocated());

    const outcome = await moveInto(relocate, [item("keys/work/id_a"), item("id_loose")], {
      kind: "group",
      name: "work",
    });

    expect(relocate).toHaveBeenCalledTimes(1);
    expect(relocate).toHaveBeenCalledWith("id_loose", { group: "work" });
    expect(outcome.unchanged).toEqual(["keys/work/id_a"]);
  });

  it("moves to the root of ~/.ssh with an empty group", async () => {
    const relocate = vi.fn(async () => relocated());

    await moveInto(relocate, [item("keys/work/id_a")], { kind: "ungrouped" });

    expect(relocate).toHaveBeenCalledWith("keys/work/id_a", { group: "" });
  });
});

describe("shownItems", () => {
  function kinded(relativePath: string, kind: string, permissionRisk = false): KeyItem {
    return { ...item(relativePath), kind, permissionRisk };
  }

  const everything = [
    kinded("id_a", "private_key"),
    kinded("id_a.pub", "public_key"),
    kinded("id_a-cert.pub", "certificate"),
    kinded("config", "config"),
    kinded("known_hosts", "known_hosts"),
    kinded(".DS_Store", "other"),
    kinded("connections/work/box.conf", "config"),
  ];

  it("shows key material and nothing else", () => {
    const shown = shownItems(everything, "keys");

    expect(shown.map((found) => found.relativePath)).toEqual(["id_a", "id_a.pub", "id_a-cert.pub"]);
  });

  it("keeps a file that needs attention even when it is not a key", () => {
    const risky = [...everything, kinded("secret.txt", "other", true)];

    const shown = shownItems(risky, "keys");

    expect(shown.map((found) => found.relativePath)).toContain("secret.txt");
  });

  it("shows everything when asked to", () => {
    expect(shownItems(everything, "all")).toHaveLength(everything.length);
  });
});

describe("keyItemGroups", () => {
  it("puts matching public material under its private key and leaves public-only files alone", () => {
    const privateKey = { ...item("id_work", "private"), fingerprint: "SHA256:work" };
    const publicKey = {
      ...item("id_work.pub", "public"),
      kind: "public_key",
      fingerprint: "SHA256:work",
    };
    const certificate = {
      ...item("id_work-cert.pub", "certificate"),
      kind: "certificate",
      fingerprint: "SHA256:certificate",
      certificate: { signedKeyFingerprint: "SHA256:work" },
    } as KeyItem;
    const standalone = {
      ...item("colleague.pub", "standalone"),
      kind: "public_key",
      fingerprint: "SHA256:colleague",
    };

    const grouped = keyItemGroups([publicKey, standalone, privateKey, certificate]);

    expect(grouped.map((group) => group.primary.id)).toEqual(["standalone", "private"]);
    expect(grouped.find((group) => group.primary.id === "private")?.related.map((entry) => entry.id)).toEqual([
      "public",
      "certificate",
    ]);
  });

  it("includes both halves when a search matches one member of a pair", () => {
    const privateKey = { ...item("id_work", "private"), fingerprint: "SHA256:work" };
    const publicKey = {
      ...item("id_work.pub", "public"),
      kind: "public_key",
      fingerprint: "SHA256:work",
    };
    const standalone = {
      ...item("colleague.pub", "standalone"),
      kind: "public_key",
      fingerprint: "SHA256:colleague",
    };

    expect(includeKeyPairContext([privateKey, publicKey, standalone], [publicKey]).map((entry) => entry.id)).toEqual([
      "private",
      "public",
    ]);
  });
});

describe("filesMovedWithKey", () => {
  const fingerprint = "SHA256:work";
  const privateKey: KeyItem = { ...item("id_work"), fingerprint };
  const publicKey: KeyItem = { ...item("id_work.pub"), kind: "public_key", fingerprint };
  const certificate: KeyItem = {
    ...item("id_work-cert.pub"),
    kind: "certificate",
    certificate: {
      keyId: "dunlin", principals: ["dunlin"], validBefore: 0, neverExpires: true,
      signedKeyType: "ssh-ed25519", signedKeyFingerprint: fingerprint,
    },
  };
  const copyInAnotherFolder: KeyItem = { ...item("backup/id_work"), fingerprint };
  const items = [copyInAnotherFolder, privateKey, certificate, publicKey, item("id_other")];

  function pathsMovedWith(key: KeyItem): string[] {
    return filesMovedWithKey(items, key).map((moved) => moved.relativePath);
  }

  it("takes the public key and the certificate, and leaves a copy of the private key behind", () => {
    expect(pathsMovedWith(privateKey)).toEqual(["id_work", "id_work-cert.pub", "id_work.pub"]);
  });

  it("takes nothing else with a public key or a certificate", () => {
    expect(pathsMovedWith(publicKey)).toEqual(["id_work.pub"]);
    expect(pathsMovedWith(certificate)).toEqual(["id_work-cert.pub"]);
  });

  it("takes nothing else with a private key whose fingerprint is not known", () => {
    expect(pathsMovedWith({ ...privateKey, fingerprint: "" })).toEqual(["id_work"]);
  });
});

describe("keyListPath", () => {
  it("names a key in a group without the keys/ that holds every group", () => {
    expect(keyListPath("keys/work/deploy_ed25519")).toBe("work/deploy_ed25519");
    expect(keyListPath("keys/work/ci/id_c")).toBe("work/ci/id_c");
  });

  it("keeps the path of a key outside any group", () => {
    expect(keyListPath("id_ed25519")).toBe("id_ed25519");
    expect(keyListPath("work/github_ed25519")).toBe("work/github_ed25519");
  });
});
