import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { VPNProfile } from "../api/vpn";
import { VPNProfileForm } from "./VPNProfileForm";

// Tailscale を選んだときのフォーム。サーバーもユーザー名も持たず、tailnet へ参加するキーと、
// マシンに付けるタグを入力する。

// oauthSecret は、OAuthクライアントのシークレットの形をした、テスト用の値である。
const oauthSecret = "tskey-client-kFixture-fixturefixturefixture";
// authKey は、認証キーの形をした、テスト用の値である。
const authKey = "tskey-auth-kFixture-fixturefixturefixture";

// renderForm は、作成のフォームを出し、Tailscale を選んで名前を入れる。
async function renderForm() {
  const user = userEvent.setup();
  const onSave = vi.fn().mockResolvedValue({ saved: true });
  render(<VPNProfileForm busy={false} onSave={onSave} />);
  await user.selectOptions(screen.getByLabelText("Type"), "tailscale");
  await user.type(screen.getByLabelText("Name"), "tailnet");
  return { user, onSave };
}

describe("VPNProfileForm with Tailscale", () => {
  it("starts from the resolver of the tailnet and asks for no server", async () => {
    await renderForm();

    expect(screen.getByLabelText("DNS inside the VPN")).toHaveValue("100.100.100.100");
    expect(screen.queryByLabelText("VPN server")).toBeNull();
  });

  it("links to the guide that prepares the key, in the language of the screen", async () => {
    await renderForm();

    expect(screen.getByRole("link", { name: "Use a Tailscale VPN (opens the documentation)" })).toHaveAttribute(
      "href",
      "https://aida0710.github.io/sshc/en/vpn/tailscale",
    );
  });

  it("sends the OAuth client secret with the tags it needs", async () => {
    const { user, onSave } = await renderForm();

    await user.type(screen.getByLabelText("Tailscale key"), oauthSecret);
    await user.type(screen.getByLabelText("Tags"), "tag:sshc, tag:ops");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(onSave).toHaveBeenCalledWith(
      { name: "tailnet", backend: "tailscale", dns: ["100.100.100.100"], tailscale: { tags: ["tag:sshc", "tag:ops"] } },
      { tailscaleAuthKey: oauthSecret },
    );
  });

  it("says at the tags that an OAuth client secret needs one, before sending", async () => {
    const { user, onSave } = await renderForm();

    await user.type(screen.getByLabelText("Tailscale key"), oauthSecret);
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Tags")).toHaveAccessibleDescription(expect.stringContaining("Enter a value."));
  });

  it("sends subnet routes and a control server of your own when they are set", async () => {
    const { user, onSave } = await renderForm();

    await user.type(screen.getByLabelText("Tailscale key"), authKey);
    await user.selectOptions(screen.getByLabelText("Subnet routes"), "Use");
    await user.type(screen.getByLabelText("Control server"), "https://headscale.example.jp");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(onSave).toHaveBeenCalledWith(
      {
        name: "tailnet",
        backend: "tailscale",
        dns: ["100.100.100.100"],
        tailscale: { acceptRoutes: true, loginServer: "https://headscale.example.jp" },
      },
      { tailscaleAuthKey: authKey },
    );
  });

  it("takes the resolver of the tailnet away again when another type is chosen", async () => {
    const { user } = await renderForm();

    await user.selectOptions(screen.getByLabelText("Type"), "l2tp_ipsec");

    expect(screen.getByLabelText("DNS inside the VPN")).toHaveValue("");
  });

  it("keeps a stored key when its field is left blank while the tags change", async () => {
    const user = userEvent.setup();
    const saved: VPNProfile = {
      name: "tailnet", backend: "tailscale", dns: ["100.100.100.100"], tailscale: { tags: ["tag:sshc"] },
    };
    const onSave = vi.fn().mockResolvedValue({ saved: true });
    render(<VPNProfileForm busy={false} editing={saved} onSave={onSave} onClose={vi.fn()} />);

    await user.type(screen.getByLabelText("Tags"), ", tag:ops");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(onSave).toHaveBeenCalledWith(
      { name: "tailnet", backend: "tailscale", dns: ["100.100.100.100"], tailscale: { tags: ["tag:sshc", "tag:ops"] } },
      {},
    );
  });
});
