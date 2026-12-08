import { describe, expect, it } from "vitest";
import type { TerminalForward } from "../api/terminalSessions";
import { forwardedLinkURL, linkOpeningFor, localhostLinkOf, openedForward, reusableForward } from "./localhostLinks";

function localForward(overrides: Partial<TerminalForward>): TerminalForward {
  return { id: "pf-1", kind: "local", listen: "127.0.0.1:41234", to: "localhost:5173", problem: "", temporary: true, ...overrides };
}

describe("localhost のリンク", () => {
  it("localhost と 127.0.0.1 のリンクは、書かれたホストとポートへ転送する", () => {
    expect(localhostLinkOf("http://localhost:5173/app?tab=1#top")).toEqual({ destination: "localhost:5173", port: 5173 });
    expect(localhostLinkOf("http://127.0.0.1:8000/")).toEqual({ destination: "127.0.0.1:8000", port: 8000 });
  });

  it("ポートの無いリンクは、スキームのポートへ転送する", () => {
    expect(localhostLinkOf("http://localhost/")).toEqual({ destination: "localhost:80", port: 80 });
    expect(localhostLinkOf("https://localhost/admin")).toEqual({ destination: "localhost:443", port: 443 });
  });

  it("ほかのホストと、HTTP でないリンクは転送しない", () => {
    expect(localhostLinkOf("http://mirage.test:5173/")).toBeNull();
    expect(localhostLinkOf("https://example.test/?redirect=http://localhost:5173")).toBeNull();
    expect(localhostLinkOf("ftp://localhost:21/")).toBeNull();
    expect(localhostLinkOf("not a url")).toBeNull();
  });
});

describe("リンクの開き方", () => {
  const sshLink = { target: "http://localhost:5173/", sessionOnAnotherMachine: true, forwarding: "on" as const, pageHostname: "127.0.0.1" };

  it("別のマシンで動くセッションの localhost のリンクは、転送してから開く", () => {
    expect(linkOpeningFor(sshLink)).toBe("forward");
  });

  it("設定が「聞く」なら開き方を選ばせ、「オフ」ならそのまま開く", () => {
    expect(linkOpeningFor({ ...sshLink, forwarding: "ask" })).toBe("ask");
    expect(linkOpeningFor({ ...sshLink, forwarding: "off" })).toBe("direct");
  });

  it("このマシンのローカルシェルのリンクと、localhost でないリンクは、そのまま開く", () => {
    expect(linkOpeningFor({ ...sshLink, sessionOnAnotherMachine: false })).toBe("direct");
    expect(linkOpeningFor({ ...sshLink, target: "https://example.test/" })).toBe("direct");
  });

  it("画面を別のマシンから開いているときは、転送の待ち受けに届かないので、そのまま開く", () => {
    expect(linkOpeningFor({ ...sshLink, pageHostname: "pelican.test" })).toBe("direct");
    expect(linkOpeningFor({ ...sshLink, pageHostname: "localhost" })).toBe("forward");
  });
});

describe("転送と開く URL", () => {
  const link = { destination: "localhost:5173", port: 5173 };

  it("同じ転送先へ動いているローカル転送があれば、それを使う", () => {
    const forwards = [
      localForward({ id: "pf-1", kind: "dynamic", to: "" }),
      localForward({ id: "pf-2", to: "localhost:5173", problem: "address_in_use" }),
      localForward({ id: "pf-3", to: "localhost:5173" }),
    ];
    expect(reusableForward(forwards, link)?.id).toBe("pf-3");
    expect(reusableForward([localForward({ to: "127.0.0.1:5173" })], link)).toBeUndefined();
  });

  it("始めた答えからは、始める前に無かった転送を選ぶ", () => {
    const listed = {
      sessions: [{
        id: "s1", kind: "ssh" as const, workspaceId: "default", title: "mirage", startedAt: "", state: "connected" as const, problem: "",
        forwards: [localForward({ id: "pf-1", listen: "127.0.0.1:40000" }), localForward({ id: "pf-2", listen: "127.0.0.1:41234" })],
      }],
      maxSessions: 8,
    };
    expect(openedForward({ listed, sessionId: "s1", link, before: new Set(["pf-1"]) })?.listen).toBe("127.0.0.1:41234");
    expect(openedForward({ listed, sessionId: "s2", link, before: new Set() })).toBeUndefined();
  });

  it("開く URL は、パスとクエリを保ち、ホストを localhost の転送のポートに替える", () => {
    expect(forwardedLinkURL("http://127.0.0.1:5173/app?tab=1#top", "127.0.0.1:41234")).toBe("http://localhost:41234/app?tab=1#top");
    expect(forwardedLinkURL("https://localhost/admin", "127.0.0.1:41234")).toBe("https://localhost:41234/admin");
  });
});
