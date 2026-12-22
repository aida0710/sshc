import { ApiError } from "../api/client";
import type { AuthenticationRouteChanges, AuthenticationRouteConfirmation, ConfigApi } from "../api/config";

export type AuthenticationRouteAnswer = AuthenticationRouteConfirmation["answer"];

// AskAboutRoutes は、行き先が変わる接続先の一覧を見せて答えを待つ。null は、保存そのものの取り消しである。
export type AskAboutRoutes = (changes: AuthenticationRouteChanges) => Promise<AuthenticationRouteAnswer | null>;

function refusedRoutes(error: unknown): AuthenticationRouteChanges | null {
  if (!(error instanceof ApiError) || error.code !== "authentication_routes_changed") return null;
  return error.problem?.authenticationRoutes ?? null;
}

// answered は、行き先の確認で断られた保存を、答えを付けて送り直す。確かめている間に設定が変わって一覧が
// 替わったら、engine が新しい一覧で断るので、もう一度尋ねる。取り消したら、断られたときの失敗をそのまま返す。
async function answered<Result>(ask: AskAboutRoutes, send: (confirmation?: AuthenticationRouteConfirmation) => Promise<Result>): Promise<Result> {
  let confirmation: AuthenticationRouteConfirmation | undefined;
  for (;;) {
    try {
      return await send(confirmation);
    } catch (error) {
      const changes = refusedRoutes(error);
      const answer = changes === null ? null : await ask(changes);
      if (changes === null || answer === null) throw error;
      confirmation = { answer, digest: changes.digest };
    }
  }
}

// confirmingAuthenticationRoutes は、行き先が変わる割り当てを確かめてから保存する ConfigApi を返す。設定を保存する
// どの画面も同じ確認になるように、画面ではなく API の手前で挟む。
export function confirmingAuthenticationRoutes(config: ConfigApi, ask: AskAboutRoutes): ConfigApi {
  const withAnswer = (confirmation: AuthenticationRouteConfirmation | undefined) =>
    confirmation === undefined ? {} : { authenticationRoutes: confirmation };
  return {
    ...config,
    save: (request) => answered(ask, (confirmation) => config.save({ ...request, ...withAnswer(confirmation) })),
    createConnection: (request) => answered(ask, (confirmation) => config.createConnection({ ...request, ...withAnswer(confirmation) })),
    updateConnection: (request) => answered(ask, (confirmation) => config.updateConnection({ ...request, ...withAnswer(confirmation) })),
    renameGroup: (from, to) => answered(ask, (confirmation) => config.renameGroup(from, to, confirmation)),
    deleteGroup: (name, destination) => answered(ask, (confirmation) => config.deleteGroup(name, destination, confirmation)),
    restore: (transactionId, path) => answered(ask, (confirmation) => config.restore(transactionId, path, confirmation)),
  };
}
