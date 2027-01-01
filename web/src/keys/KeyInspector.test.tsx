import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { KeyInspector } from "./KeyInspector";
import type { KeyItem } from "./api";
import { LanguageProvider } from "../i18n/context";

const item: KeyItem = {
  id: "1",
  relativePath: "id_work",
  kind: "private_key",
  container: "",
  algorithm: "ed25519",
  keyType: "ssh-ed25519",
  bits: 256,
  encrypted: true,
  fingerprint: "SHA256:abcdef",
  comment: "aida@laptop",
  permission: "0600",
  permissionRisk: false,
  references: [
    {
      directive: "IdentityFile",
      configPath: "config",
      line: 3,
      condition: "",
      hostPatterns: ["build-*"],
      value: "~/.ssh/id_work",
    },
  ],
  notes: [],
};

describe("KeyInspector", () => {
  it("shows the complete technical identity", () => {
    render(<KeyInspector item={item} related={[]} now={0} />);

    expect(screen.getByText("SHA256:abcdef")).toBeInTheDocument();
    expect(screen.getByText("Ed25519")).toBeInTheDocument();
    expect(screen.getByText("0600")).toBeInTheDocument();
    expect(screen.getByText("build-*")).toBeInTheDocument();
    expect(screen.getByText("Private key")).toBeInTheDocument();
    expect(screen.queryByText("private_key")).not.toBeInTheDocument();
  });

  it("uses the Japanese label instead of exposing the key kind code", () => {
    render(<LanguageProvider initial="ja"><KeyInspector item={item} related={[]} now={0} /></LanguageProvider>);

    expect(screen.getByText("秘密鍵")).toBeInTheDocument();
    expect(screen.queryByText("private_key")).not.toBeInTheDocument();
  });

  it("says where the key is referenced from when the line is in no Host block", () => {
    const [reference] = item.references;
    const references = [
      { ...reference!, hostPatterns: [], condition: "Match host dunlin", line: 5 },
      { ...reference!, hostPatterns: [], condition: "", line: 1 },
    ];
    render(<KeyInspector item={{ ...item, references }} related={[]} now={0} />);

    expect(screen.getByText("Match host dunlin · config:5, Outside any Host or Match block · config:1")).toBeInTheDocument();
  });

  it("says so when nothing names the key", () => {
    render(<KeyInspector item={{ ...item, references: [] }} related={[]} now={0} />);

    expect(screen.getByText("No connection references this key")).toBeInTheDocument();
  });

  it("marks permissions that are too open", () => {
    render(<KeyInspector item={{ ...item, permission: "0644", permissionRisk: true }} related={[]} now={0} />);

    expect(screen.getByText("Permissions too open")).toBeInTheDocument();
  });
});
