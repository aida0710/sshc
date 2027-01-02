import { describe, expect, it } from "vitest";
import { searchPalette, type SearchableItem } from "./paletteSearch";

function host(name: string): SearchableItem {
  return { kind: "host", name, label: `Connect to ${name}`, detail: "", search: `${name} host` };
}

describe("searchPalette", () => {
  it("puts the connection whose name starts with what was typed before ones that only contain it", () => {
    const items = [host("orchid-web-01"), host("orchid-web-02"), host("analytics-web"), host("web-01"), host("web")];
    expect(searchPalette(items, "web").map((item) => item.name)).toEqual(["web", "web-01", "orchid-web-01", "orchid-web-02", "analytics-web"]);
  });

  it("keeps the kinds in their order and finds an item only when every word is in it", () => {
    const session: SearchableItem = { kind: "session", name: "web", label: "web", detail: "connected · web-01", search: "session" };
    const items = [host("orchid-web-01"), session, host("db")];
    expect(searchPalette(items, "web").map((item) => `${item.kind}:${item.name}`)).toEqual(["host:orchid-web-01", "session:web"]);
    expect(searchPalette(items, "web connected").map((item) => item.name)).toEqual(["web"]);
  });

  it("finds every word typed irrespective of case, in the details as well as the name", () => {
    const file: SearchableItem = { kind: "file", name: "SSH Config", label: "SSH Config", detail: "/HOME/AIDA/.ssh/config", search: "settings" };
    expect(searchPalette([file], "home config")).toEqual([file]);
    expect(searchPalette([file], "host config")).toEqual([]);
  });

  describe("名前のほかの値（fallbackSearch）でも探す接続先", () => {
    const pelican: SearchableItem = { ...host("pelican"), fallbackSearch: "deploy@birds.example.com:2222" };
    const snippet: SearchableItem = { kind: "snippet", name: "deploy", label: "deploy", detail: "make release", search: "snippet" };
    const namesFound = (items: SearchableItem[], query: string) => searchPalette(items, query).map((item) => `${item.kind}:${item.name}`);

    it("その値だけで見つかると、ほかの種類の結果の後ろに並ぶ", () => {
      expect(namesFound([pelican, snippet], "deploy")).toEqual(["snippet:deploy", "host:pelican"]);
    });

    it("その値を2行目に出していても、ほかの種類の結果の後ろに並ぶ", () => {
      const withAddressShown: SearchableItem = { ...pelican, detail: "deploy@birds.example.com:2222" };
      expect(namesFound([withAddressShown, snippet], "deploy")).toEqual(["snippet:deploy", "host:pelican"]);
    });

    it("名前でも見つかると、種類の順のまま並ぶ", () => {
      const named: SearchableItem = { ...host("deploy-01"), fallbackSearch: "deploy@birds.example.com" };
      expect(namesFound([pelican, named, snippet], "deploy")).toEqual(["host:deploy-01", "snippet:deploy", "host:pelican"]);
    });

    it("名前とその値に分かれた語でも見つかる", () => {
      expect(namesFound([pelican, host("dunlin"), snippet], "pelican 2222")).toEqual(["host:pelican"]);
    });
  });

  it("keeps every item in its order when nothing is typed", () => {
    const items = [host("b"), host("a")];
    expect(searchPalette(items, "  ").map((item) => item.name)).toEqual(["b", "a"]);
  });
});
