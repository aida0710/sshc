import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { holdDraftsForLock } from "../routing/draftsAcrossLock";
import { ApiError } from "../api/client";
import { LanguageProvider } from "../i18n/context";
import { vaultStatus } from "../testing/vaultStatus";
import { MasterPasswordSection } from "./MasterPasswordSection";

async function changeRefusedWith(error: Error) {
  render(
    <LanguageProvider initial="ja">
      <MasterPasswordSection api={{
        passwordVault: vi.fn().mockResolvedValue(vaultStatus()),
        changeMasterPassword: vi.fn().mockRejectedValue(error),
      }} />
    </LanguageProvider>,
  );
  await userEvent.type(await screen.findByLabelText("現在のマスターパスワード"), "the current password");
  await userEvent.type(screen.getByLabelText("新しいマスターパスワード"), "the next password");
  await userEvent.type(screen.getByLabelText("新しいマスターパスワード（確認）"), "the next password");
  await userEvent.click(screen.getByRole("button", { name: "マスターパスワードを変更" }));
  return screen.findByText(/^マスターパスワードを変更できませんでした。/);
}

it("空き容量が足りずに変更できなかったときは、理由と、前のマスターパスワードのままであることを伝える", async () => {
  const failure = await changeRefusedWith(new ApiError("vault_storage_full", 507, null));

  expect(failure).toHaveTextContent("前のマスターパスワードのままです。");
  expect(failure).toHaveTextContent("空き容量が不足しています。");
});

// エンジンが変更し終えたあとで、応答だけが届かないことがある。
it.each([
  ["ブラウザから送れなかったか、答えが届かなかった", new TypeError("offline")],
  ["リモートセッションの接続が途中で切れた", new ApiError("remote_engine_failed", 500, null)],
  ["理由の分からない失敗の答えが返った", new ApiError("request_failed", 502, null)],
])("エンジンが変更し終えたか分からないとき（%s）は、前のマスターパスワードのままとは言わない", async (_situation, error) => {
  expect(await changeRefusedWith(error)).not.toHaveTextContent("前のマスターパスワードのまま");
});

it("新しいパスワードと確認が違えば、確認の欄でそう伝える", async () => {
  render(
    <LanguageProvider initial="ja">
      <MasterPasswordSection api={{ passwordVault: vi.fn().mockResolvedValue(vaultStatus()), changeMasterPassword: vi.fn() }} />
    </LanguageProvider>,
  );
  await screen.findByLabelText("現在のマスターパスワード");
  const confirmation = screen.getByLabelText("新しいマスターパスワード（確認）");
  await userEvent.type(screen.getByLabelText("新しいマスターパスワード"), "pelican");
  await userEvent.type(confirmation, "pelicam");

  expect(confirmation).toHaveAccessibleDescription("パスワードが一致しません。");
});

it("新しいマスターパスワードを入力中にロックすると、消えることを伝える", async () => {
  render(
    <LanguageProvider initial="ja">
      <MasterPasswordSection api={{ passwordVault: vi.fn().mockResolvedValue(vaultStatus()), changeMasterPassword: vi.fn() }} />
    </LanguageProvider>,
  );
  await screen.findByLabelText("現在のマスターパスワード");
  expect(holdDraftsForLock()).toBe("nothing");

  await userEvent.type(screen.getByLabelText("新しいマスターパスワード"), "x");

  expect(holdDraftsForLock()).toBe("changes");
});
