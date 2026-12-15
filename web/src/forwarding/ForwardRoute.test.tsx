import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LanguageProvider } from "../i18n/context";
import { ForwardRoute } from "./ForwardRoute";
import type { ForwardDraft } from "./forwardRoutePoints";

function shownRoute(draft: ForwardDraft): string[] {
  const { container } = render(<LanguageProvider initial="ja"><ForwardRoute placement="page" draft={draft} /></LanguageProvider>);
  return Array.from(container.querySelectorAll("p"), (line) => line.textContent ?? "");
}

describe("ForwardRoute", () => {
  it("ローカル転送では、クライアントで待ち受けてSSH接続先から接続する", () => {
    expect(shownRoute({ kind: "local", sshServer: "r100", listenPort: "8080", destination: "db.internal:5432" }))
      .toEqual(["クライアントで待ち受け", "127.0.0.1:8080", "r100から接続", "db.internal:5432"]);
  });

  it("リモート転送では、SSH接続先で待ち受けてクライアントから接続する", () => {
    expect(shownRoute({ kind: "remote", sshServer: "r100", listenPort: "9080", destination: "127.0.0.1:3000" }))
      .toEqual(["r100で待ち受け", "127.0.0.1:9080", "クライアントから接続", "127.0.0.1:3000"]);
  });

  it("SOCKSプロキシでは、前に入力した転送先ではなく、アプリが宛先を指定することを示す", () => {
    expect(shownRoute({ kind: "dynamic", sshServer: "r100", listenPort: "1080", destination: "127.0.0.1:3000" }))
      .toEqual(["クライアントで待ち受け", "127.0.0.1:1080", "r100から接続", "アプリが指定する宛先"]);
  });

  it("入力する前は、どの欄の値が入るかを示す", () => {
    expect(shownRoute({ kind: "local", sshServer: "r100", listenPort: "", destination: "" }))
      .toEqual(["クライアントで待ち受け", "127.0.0.1:ポート", "r100から接続", "転送先"]);
  });
});
