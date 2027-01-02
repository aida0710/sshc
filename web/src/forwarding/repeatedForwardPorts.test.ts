import { describe, expect, it } from "vitest";
import { repeatedForwardPorts } from "./repeatedForwardPorts";

const web = { keyword: "LocalForward", values: ["8080", "127.0.0.1:80"] };
const admin = { keyword: "localforward", values: ["127.0.0.1:8080", "127.0.0.1:8081"] };
const socks = { keyword: "DynamicForward", values: ["8080"] };
const back = { keyword: "RemoteForward", values: ["8080", "127.0.0.1:3000"] };

describe("repeatedForwardPorts", () => {
  it("同じポートで待ち受けるローカル転送とSOCKSプロキシを、1つの組にまとめる", () => {
    expect(repeatedForwardPorts([web, admin, socks])).toEqual([{ port: "8080", onServer: false, forwards: [web, admin, socks] }]);
  });

  it("SSH接続先で待ち受けるリモート転送は、同じ番号のローカルポートと重ならない", () => {
    expect(repeatedForwardPorts([web, back])).toEqual([]);
    expect(repeatedForwardPorts([back, web, back])).toEqual([{ port: "8080", onServer: true, forwards: [back, back] }]);
  });

  it("sshcが開けない書き方の転送は数えない", () => {
    expect(repeatedForwardPorts([back, { keyword: "RemoteForward", values: ["8080"] }])).toEqual([]);
    expect(repeatedForwardPorts([web, { keyword: "LocalForward", values: ["/tmp/web.sock", "127.0.0.1:80"] }])).toEqual([]);
  });
});
