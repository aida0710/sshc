import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { HostDetail } from "../api/config";
import { AdvancedSettings } from "./AdvancedSettings";
import type { InheritedForward } from "./inheritedForwards";

const detail: HostDetail = {
  form: {
    entry: {
      identity: { path: "config", alias: "bastion" },
      file: { path: "config", absolute: "/home/tester/.ssh/config" },
      line: 1,
      patterns: ["bastion"],
      editable: true,
    },
    fields: [
      { line: 2, keyword: "ProxyJump", values: ["edge"], category: "jump", editable: true },
      { line: 3, keyword: "Compression", values: ["yes"], category: "advanced", editable: true },
    ],
    raw: "Host bastion\n\tProxyJump edge\n\tCompression yes\n",
    comment: "",
    commentLines: 0,
  },
  metadata: { identity: { path: "config", alias: "bastion" } },
  effective: { alias: "bastion", entries: [] },
  file: {
    file: { path: "config", absolute: "/home/tester/.ssh/config" },
    contents: "Host bastion\n\tProxyJump edge\n\tCompression yes\n",
    digest: "digest",
    editable: true,
    exists: true,
  },
};

function renderAdvanced(area: "Settings" | "Raw" = "Raw", selected = detail, inheritedForwards: InheritedForward[] = []) {
  const props = {
    detail: selected,
    inheritedForwards,
    area,
    onAreaChange: vi.fn(),
    onFieldEdits: vi.fn(),
    onBlockRaw: vi.fn(),
    disabled: false,
    onDirtyChange: vi.fn(),
  };
  const rendered = render(<AdvancedSettings {...props} />);
  return { props, ...rendered };
}

describe("AdvancedSettings", () => {
  it("keeps a Raw draft across internal views and blocks another editor until discard", async () => {
    const user = userEvent.setup();
    const harness = renderAdvanced();
    const raw = screen.getByLabelText(/Block text/);
    await user.clear(raw);
    await user.type(raw, "Host bastion\n\tPort 2200\n");
    expect(harness.props.onDirtyChange).toHaveBeenCalledWith(true);

    harness.rerender(<AdvancedSettings {...harness.props} area="Settings" />);
    expect(screen.getByLabelText("Compression")).toBeDisabled();
    expect(screen.getByText(/Raw has unsaved changes/)).toBeInTheDocument();

    harness.rerender(<AdvancedSettings {...harness.props} area="Raw" />);
    expect(screen.getByLabelText(/Block text/)).toHaveValue("Host bastion\n\tPort 2200\n");
    await user.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(screen.getByLabelText(/Block text/)).toHaveValue(detail.form.raw);
  });

  it("keeps Raw read-only while a directive draft owns the editor", async () => {
    const user = userEvent.setup();
    const harness = renderAdvanced("Settings");
    await user.clear(screen.getByLabelText("Compression"));
    await user.type(screen.getByLabelText("Compression"), "no");

    harness.rerender(<AdvancedSettings {...harness.props} area="Raw" />);
    expect(screen.getByLabelText(/Block text/)).toBeDisabled();
    expect(screen.getByText(/Directives have unsaved changes/)).toBeInTheDocument();
  });

  it("sends semantic field edits only from the active directive draft", async () => {
    const user = userEvent.setup();
    const harness = renderAdvanced("Settings");
    await user.clear(screen.getByLabelText("Compression"));
    await user.type(screen.getByLabelText("Compression"), "no");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(harness.props.onFieldEdits).toHaveBeenCalledWith([
      { action: "set", line: 3, values: ["no"] },
    ]);
    expect(harness.props.onBlockRaw).not.toHaveBeenCalled();
  });

  it("removes the line of a directive whose value is emptied, so that the inherited value is used again", async () => {
    const user = userEvent.setup();
    const harness = renderAdvanced("Settings");
    await user.clear(screen.getByLabelText("Compression"));
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(harness.props.onFieldEdits).toHaveBeenCalledWith([{ action: "remove", line: 3 }]);
  });

  it("asks for a value instead of adding a directive without one", async () => {
    const user = userEvent.setup();
    renderAdvanced("Settings");
    await user.type(screen.getByLabelText("New directive"), "ServerAliveInterval");
    await user.click(within(screen.getByRole("region", { name: "Other settings" })).getByRole("button", { name: "Add" }));

    expect(screen.getByText("Enter a value for ServerAliveInterval.")).toBeInTheDocument();
    expect(screen.getByLabelText("New directive")).toHaveValue("ServerAliveInterval");
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("counts a Raw draft as saved as soon as the save succeeds, before the host is loaded again", async () => {
    const user = userEvent.setup();
    const harness = renderAdvanced();
    harness.props.onBlockRaw.mockResolvedValue(undefined);
    await user.type(screen.getByLabelText(/Block text/), "\tPort 2200\n");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(harness.props.onBlockRaw).toHaveBeenCalledWith(`${detail.form.raw}\tPort 2200\n`);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(harness.props.onDirtyChange).toHaveBeenLastCalledWith(false);
    expect(screen.getByLabelText(/Block text/)).toHaveValue(`${detail.form.raw}\tPort 2200\n`);
  });

  it("keeps a directive draft to save again when the save fails", async () => {
    const user = userEvent.setup();
    const harness = renderAdvanced("Settings");
    harness.props.onFieldEdits.mockRejectedValue(new Error("stale_base"));
    await user.clear(screen.getByLabelText("Compression"));
    await user.type(screen.getByLabelText("Compression"), "no");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.getByLabelText("Compression")).toHaveValue("no");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    expect(harness.props.onDirtyChange).toHaveBeenLastCalledWith(true);
  });

  it("says which directives a previous line in the block already decided", () => {
    const duplicated: HostDetail = {
      ...detail,
      form: {
        ...detail.form,
        fields: [
          ...detail.form.fields,
          { line: 4, keyword: "Compression", values: ["no"], category: "advanced", editable: true, duplicate: true },
        ],
      },
    };
    render(
      <AdvancedSettings
        detail={duplicated}
        inheritedForwards={[]}
        area="Settings"
        onAreaChange={vi.fn()}
        onFieldEdits={vi.fn()}
        onBlockRaw={vi.fn()}
        disabled={false}
        onDirtyChange={vi.fn()}
      />,
    );

    expect(screen.getByText(/OpenSSH keeps the first one/)).toBeInTheDocument();
  });

  it("keeps the single quotes of a command the user edits, because the shell reads it", async () => {
    const user = userEvent.setup();
    const withCommand: HostDetail = {
      ...detail,
      form: {
        ...detail.form,
        fields: [
          ...detail.form.fields,
          { line: 4, keyword: "RemoteCommand", values: ["awk '{print $1}' /etc/passwd"], category: "advanced", editable: true },
        ],
      },
    };
    const harness = renderAdvanced("Settings", withCommand);
    const command = screen.getByLabelText("RemoteCommand");
    expect(command).toHaveValue("awk '{print $1}' /etc/passwd");

    await user.clear(command);
    await user.click(command);
    await user.paste("awk -F: '{print $1}' /etc/passwd");
    await user.click(screen.getByLabelText("New directive"));
    await user.paste("LocalCommand");
    await user.click(screen.getByLabelText("New value"));
    await user.paste("sh -c 'echo $PPID'");
    await user.click(screen.getAllByRole("button", { name: "Add" })[1]!);
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(harness.props.onFieldEdits).toHaveBeenCalledWith([
      { action: "set", line: 4, values: ["awk -F: '{print $1}' /etc/passwd"] },
      { action: "add", keyword: "LocalCommand", values: ["sh -c 'echo $PPID'"] },
    ]);
  });

  it("adds a remote tunnel using the SSH server port and an engine destination", async () => {
    const user = userEvent.setup();
    const harness = renderAdvanced("Settings");
    await user.selectOptions(screen.getByLabelText("Type"), "remote");
    await user.type(screen.getByLabelText("SSH server port"), "9080");
    await user.type(screen.getByLabelText("Destination"), "127.0.0.1:3000");
    await user.click(screen.getAllByRole("button", { name: "Add" })[0]!);
    expect(screen.getByRole("cell", { name: /127\.0\.0\.1:3000/ })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(harness.props.onFieldEdits).toHaveBeenCalledWith([{ action: "add", keyword: "RemoteForward", values: ["9080", "127.0.0.1:3000"] }]);
  });

  it("shows a saved RemoteForward in the forwarding view and allows its removal", async () => {
    const saved: HostDetail = { ...detail, form: { ...detail.form, fields: [
      ...detail.form.fields,
      { line: 4, keyword: "RemoteForward", values: ["9080", "127.0.0.1:3000"], category: "advanced", editable: true },
    ] } };
    const harness = renderAdvanced("Settings", saved);
    expect(screen.getByRole("row", { name: /Remote tunnel.*9080 127\.0\.0\.1:3000/ })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Remove RemoteForward" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(harness.props.onFieldEdits).toHaveBeenCalledWith([{ action: "remove", line: 4 }]);
  });

  it("adds and removes Local and Dynamic forwarding through semantic edits", async () => {
    const forwarded: HostDetail = {
      ...detail,
      form: {
        ...detail.form,
        fields: [
          ...detail.form.fields,
          { line: 4, keyword: "DynamicForward", values: ["1080"], category: "advanced", editable: true },
        ],
      },
    };
    const user = userEvent.setup();
    const harness = renderAdvanced("Settings", forwarded);
    await user.click(screen.getByRole("button", { name: "Remove DynamicForward" }));
    await user.type(screen.getByLabelText("Local port"), "8080");
    await user.type(screen.getByLabelText("Destination"), "db.internal:5432");
    await user.click(screen.getAllByRole("button", { name: "Add" })[0]!);
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(harness.props.onFieldEdits).toHaveBeenCalledWith([
      { action: "remove", line: 4 },
      { action: "add", keyword: "LocalForward", values: ["8080", "db.internal:5432"] },
    ]);
  });

  // OpenSSH も sshc も、同じポートの2つ目の待ち受けを開けない。
  it("同じローカルポートの転送を足すと、どの2つが重なるかを出して、片方を削除するまで保存を止める", async () => {
    const saved: HostDetail = { ...detail, form: { ...detail.form, fields: [
      ...detail.form.fields,
      { line: 4, keyword: "LocalForward", values: ["8080", "127.0.0.1:80"], category: "advanced", editable: true },
    ] } };
    const user = userEvent.setup();
    const harness = renderAdvanced("Settings", saved);
    await user.selectOptions(screen.getByLabelText("Type"), "dynamic");
    await user.type(screen.getByLabelText("Local port"), "8080");
    await user.click(screen.getAllByRole("button", { name: "Add" })[0]!);

    const repeated = /local port 8080 \(Local tunnel 127\.0\.0\.1:80, SOCKS proxy\)/;
    expect(screen.getByText(repeated)).toBeVisible();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Remove LocalForward" }));
    expect(screen.queryByText(repeated)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(harness.props.onFieldEdits).toHaveBeenCalledWith([
      { action: "remove", line: 4 },
      { action: "add", keyword: "DynamicForward", values: ["8080"] },
    ]);
  });

  it("前から重なっている転送は知らせるが、ほかの設定の保存は止めない", async () => {
    const repeated: HostDetail = { ...detail, form: { ...detail.form, fields: [
      ...detail.form.fields,
      { line: 4, keyword: "RemoteForward", values: ["9080", "127.0.0.1:3000"], category: "advanced", editable: true },
      { line: 5, keyword: "RemoteForward", values: ["9080", "127.0.0.1:3001"], category: "advanced", editable: true },
    ] } };
    const user = userEvent.setup();
    renderAdvanced("Settings", repeated);
    expect(screen.getByText(/port 9080 of the SSH server \(Remote tunnel 127\.0\.0\.1:3000, Remote tunnel 127\.0\.0\.1:3001\)/)).toBeVisible();

    await user.clear(screen.getByLabelText("Compression"));
    await user.type(screen.getByLabelText("Compression"), "no");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  describe("継承した転送との重なり", () => {
    const fromGroup: InheritedForward = {
      keyword: "LocalForward", values: ["8080", "db.example:5432"], origin: { group: "work", heading: "Host bastion", file: "groups.sshc.conf", line: 6 },
    };
    const fromWildcard: InheritedForward = {
      keyword: "DynamicForward", values: ["8080"], origin: { group: "", heading: "Host *", file: "config", line: 12 },
    };

    it("どの転送と重なるかを、継承元のグループか見出し、ファイル、行と一緒に知らせる", () => {
      const saved: HostDetail = { ...detail, form: { ...detail.form, fields: [
        ...detail.form.fields,
        { line: 4, keyword: "LocalForward", values: ["8080", "127.0.0.1:80"], category: "advanced", editable: true },
      ] } };
      renderAdvanced("Settings", saved, [fromGroup, fromWildcard]);

      const notice = screen.getByText(/local port 8080/);
      expect(notice).toHaveTextContent("Local tunnel 127.0.0.1:80");
      expect(notice).toHaveTextContent("Local tunnel db.example:5432 inherited from group work at groups.sshc.conf:6");
      expect(notice).toHaveTextContent("SOCKS proxy inherited from Host * at config:12");
    });

    it("継承した転送と重なる転送を足しても、保存は止めない", async () => {
      const user = userEvent.setup();
      const harness = renderAdvanced("Settings", detail, [fromGroup]);
      await user.type(screen.getByLabelText("Local port"), "8080");
      await user.type(screen.getByLabelText("Destination"), "127.0.0.1:80");
      await user.click(screen.getAllByRole("button", { name: "Add" })[0]!);

      expect(screen.getByText(/inherited from group work/)).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Save" }));
      expect(harness.props.onFieldEdits).toHaveBeenCalledWith([
        { action: "add", keyword: "LocalForward", values: ["8080", "127.0.0.1:80"] },
      ]);
    });

    it("この接続先の2つの転送も重なるときは、継承した転送があっても保存を止める", async () => {
      const user = userEvent.setup();
      renderAdvanced("Settings", detail, [fromGroup]);
      for (const destination of ["127.0.0.1:80", "127.0.0.1:81"]) {
        await user.type(screen.getByLabelText("Local port"), "8080");
        await user.type(screen.getByLabelText("Destination"), destination);
        await user.click(screen.getAllByRole("button", { name: "Add" })[0]!);
      }

      expect(screen.getByText(/inherited from group work/)).toBeVisible();
      expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    });

    it("この接続先の転送と重ならなければ、継承した転送どうしの重なりは知らせない", () => {
      renderAdvanced("Settings", detail, [fromGroup, fromWildcard]);
      expect(screen.queryByText(/8080/)).not.toBeInTheDocument();
    });
  });

  it("hides the fixed destination for a Dynamic SOCKS proxy", async () => {
    const user = userEvent.setup();
    renderAdvanced("Settings");

    const destination = screen.getByLabelText("Destination");
    expect(destination).toHaveAttribute("placeholder", "127.0.0.1:5432");
    expect(screen.getByText("Connects from bastion").nextElementSibling).toHaveTextContent("Destination");
    await user.selectOptions(screen.getByLabelText("Type"), "dynamic");
    expect(screen.queryByLabelText("Destination")).not.toBeInTheDocument();
    expect(screen.getByText("Address chosen by the application")).toBeVisible();
  });

  it("puts forwarding and the other directives in their own parts, and leaves the 基本 fields out", () => {
    const mixed: HostDetail = { ...detail, form: { ...detail.form, fields: [
      { line: 2, keyword: "HostName", values: ["203.0.113.10"], category: "basic", editable: true },
      { line: 3, keyword: "ProxyJump", values: ["edge"], category: "jump", editable: true },
      { line: 4, keyword: "LocalForward", values: ["8888", "127.0.0.1:8888"], category: "advanced", editable: true },
      { line: 5, keyword: "Compression", values: ["yes"], category: "advanced", editable: true },
    ] } };
    renderAdvanced("Settings", mixed);

    expect(screen.getByRole("region", { name: "Port forwarding" })).toHaveTextContent("127.0.0.1:8888");
    expect(screen.getByRole("region", { name: "Other settings" })).toContainElement(screen.getByLabelText("Compression"));
    expect(screen.queryByLabelText("HostName")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("ProxyJump")).not.toBeInTheDocument();
  });

  it("goes back from the block's text to the settings", async () => {
    const user = userEvent.setup();
    const harness = renderAdvanced("Raw");
    await user.click(screen.getByRole("button", { name: "Back to the settings" }));
    expect(harness.props.onAreaChange).toHaveBeenCalledWith("Settings");
  });
});
