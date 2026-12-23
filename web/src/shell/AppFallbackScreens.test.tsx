import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { LanguageProvider } from "../i18n/context";
import { BootstrapErrorScreen, SessionEndedScreen } from "./AppFallbackScreens";

function showEnded(keptRegistration: string) {
  render(
    <LanguageProvider initial="ja">
      <SessionEndedScreen keptRegistration={keptRegistration} />
    </LanguageProvider>,
  );
  return screen.getByRole("alert");
}

it("サインアウトで登録を消せなかったときは、理由と、残った登録の消し方を伝える", () => {
  const ended = showEnded("browser_registration_storage_full");

  expect(ended).toHaveTextContent("サインアウトしましたが、このブラウザの登録を削除できませんでした。クライアントの空き容量が不足しています。");
  expect(ended).toHaveTextContent("［ほかのブラウザをサインアウト］");
  expect(ended).not.toHaveTextContent("登録が無いか、無効");
});

it("ほかの理由で終わったときは、登録が使えないことと、サインインし直す方法を伝える", () => {
  expect(showEnded("")).toHaveTextContent("このブラウザの登録が無いか、無効になっています。ターミナルでsshcを一度実行すると、もう一度サインインできます。");
});

function showBootstrapError(failure: string) {
  render(
    <LanguageProvider initial="ja">
      <BootstrapErrorScreen failure={failure} requestFailure={null} version="0.1.0" onCloseFailure={vi.fn()} />
    </LanguageProvider>,
  );
  return screen.getByRole("alert");
}

it("空き容量が足りずにサインインできないときは、登録し直すことではなく、空き容量を増やすことを案内する", () => {
  const refused = showBootstrapError("browser_registration_storage_full");

  expect(refused).toHaveTextContent("サインインできません。クライアントの空き容量が不足しています。空き容量を増やしてください。");
  expect(refused).not.toHaveTextContent("登録し直してください");
});
