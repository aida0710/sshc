import { describe, expect, it } from "vitest";
import { documentationPageURL, tailscaleGuidePage } from "./sshcDocumentation";

describe("documentationPageURL", () => {
  it("points a Japanese screen at the page under the root of the site", () => {
    expect(documentationPageURL("ja", tailscaleGuidePage)).toBe("https://aida0710.github.io/sshc/vpn/tailscale");
  });

  it("points an English screen at the page under /en", () => {
    expect(documentationPageURL("en", tailscaleGuidePage)).toBe("https://aida0710.github.io/sshc/en/vpn/tailscale");
  });
});
