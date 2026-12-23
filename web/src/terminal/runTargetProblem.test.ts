import { expect, it } from "vitest";
import { ApiError } from "../api/client";
import { translatorFor } from "../testing/translator";
import { runTargetProblemText, runTargetRefusalText } from "./runTargetProblem";

it("ほかのタブで外されたリモートセッションは、外されたことを理由に言う", () => {
  const refusal = new ApiError("remote_engine_not_added", 404, null);
  expect(runTargetRefusalText(translatorFor("ja"), refusal, "r100").reason).toBe("r100はリモートセッションの一覧から外されています。");
});

function connectFailure(reason: string, extra: { waitedSeconds?: number } = {}): ApiError {
  return new ApiError("remote_engine_connect_failed", 502, { code: "remote_engine_connect_failed", message: "request rejected", reason, ...extra });
}

it("応答しない接続先を追加できなかったときは、待った秒数を添えて、応答が無かったことを言う", () => {
  const failure = connectFailure("connect_timed_out", { waitedSeconds: 12 });
  expect(runTargetProblemText(translatorFor("ja"), failure, "dunlin"))
    .toBe("dunlinへ接続できませんでした。応答がありません（12秒）。接続先の電源とネットワーク、ファイアウォールを確認してください。");
});

it("接続先に断られたときは、見出しに続けて、断られたことを理由に言う", () => {
  const refusal = connectFailure("connect_refused");
  expect(runTargetRefusalText(translatorFor("ja"), refusal, "dunlin")).toEqual({
    heading: "dunlinにSSHで接続できませんでした", reason: "接続を拒否されました。SSHサーバーの稼働状況とポート番号を確認してください。",
  });
});

it("理由の分からない失敗には、理由を付けない", () => {
  const failure = connectFailure("connection_failed");
  expect(runTargetProblemText(translatorFor("ja"), failure, "dunlin")).toBe("dunlinへ接続できませんでした。");
  expect(runTargetRefusalText(translatorFor("ja"), failure, "dunlin").reason).toBe("");
});
