import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import { SnippetRunSection } from "./SnippetRunSection";
import type { Preview } from "./api";

const preview = {
  snippetId: "alpha",
  evidence: "evidence",
  actionToken: "token",
  actionExpiresAt: "2026-10-27T00:05:00Z",
  targets: [{
    targetId: "gpu-01",
    target: {
      alias: "gpu-01",
      hostName: "gpu-01.lab.internal",
      user: "aida",
      port: "22",
      route: [
        { alias: "bastion", hostName: "203.0.113.10", user: "ops", port: "2222" },
        { alias: "relay", hostName: "198.51.100.9", user: "ops", port: "22", proxyCommand: "nc %h %p" },
      ],
    },
    command: "nvidia-smi",
  }],
} as unknown as Preview;

it("names a ProxyCommand only for the hops that have one", () => {
  render(
    <SnippetRunSection
      aliases={["gpu-01"]}
      targets={["gpu-01"]}
      preview={preview}
      job={null}
      previewing={false}
      running={false}
      cancelling={false}
      busy={false}
      onTargetsChange={vi.fn()}
      onPreview={vi.fn()}
      onRun={vi.fn()}
      onCancel={vi.fn()}
    />,
  );

  expect(screen.getByText("1. ops@203.0.113.10:2222")).toBeInTheDocument();
  expect(screen.getByText("2. ops@198.51.100.9:22 · ProxyCommand: nc %h %p")).toBeInTheDocument();
  expect(screen.queryByText(/undefined/)).not.toBeInTheDocument();
});

function RunSectionWithTargets({ aliases }: { aliases: string[] }) {
  const [targets, setTargets] = useState<string[]>([]);
  return (
    <SnippetRunSection
      aliases={aliases}
      targets={targets}
      preview={null}
      job={null}
      previewing={false}
      running={false}
      cancelling={false}
      busy={false}
      onTargetsChange={setTargets}
      onPreview={vi.fn()}
      onRun={vi.fn()}
      onCancel={vi.fn()}
    />
  );
}

it("narrows the hosts by name, selects all that match at once, and says how many are selected", async () => {
  render(<RunSectionWithTargets aliases={["web-10", "web-2", "db-1"]} />);
  expect(screen.getAllByRole("checkbox").map((checkbox) => checkbox.closest("label")?.textContent)).toEqual(["db-1", "web-2", "web-10"]);

  await userEvent.type(screen.getByRole("searchbox", { name: "Search connections" }), "web");
  expect(screen.queryByRole("checkbox", { name: "db-1" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Select matches" }));

  expect(screen.getByText("2 selected")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Preview execution" })).toBeEnabled();
  await userEvent.click(screen.getByRole("button", { name: "Clear" }));
  expect(screen.getByText("0 selected")).toBeInTheDocument();
  expect(screen.getAllByRole("checkbox")).toHaveLength(3);
});

it("says that one run takes no more than 64 hosts, and does not send more", async () => {
  render(<RunSectionWithTargets aliases={Array.from({ length: 65 }, (_, index) => `pelican-${index + 1}`)} />);
  await userEvent.click(screen.getByRole("button", { name: "Select matches" }));
  expect(screen.getByText("One run takes up to 64 connections.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Preview execution" })).toBeDisabled();

  await userEvent.click(screen.getByRole("checkbox", { name: "pelican-1" }));
  expect(screen.queryByText("One run takes up to 64 connections.")).toBeNull();
  expect(screen.getByRole("button", { name: "Preview execution" })).toBeEnabled();
});

it("出力が途中で切れた接続先にだけ、途中までであることを出す", () => {
  render(
    <SnippetRunSection
      aliases={["r100", "pelican"]}
      targets={["r100", "pelican"]}
      preview={null}
      job={{
        id: "job", status: "completed", startedAt: "2026-10-27T00:00:00Z",
        results: [
          { targetId: "r100", alias: "r100", status: "succeeded", exitCode: 0, stdout: "first lines", truncated: true },
          { targetId: "pelican", alias: "pelican", status: "succeeded", exitCode: 0, stdout: "every line" },
        ],
      }}
      previewing={false}
      running={false}
      cancelling={false}
      busy={false}
      onTargetsChange={vi.fn()}
      onPreview={vi.fn()}
      onRun={vi.fn()}
      onCancel={vi.fn()}
    />,
  );

  const notice = screen.getByText("The output is long, so only its beginning is shown.");
  expect(notice.parentElement).toHaveTextContent("first lines");
});
