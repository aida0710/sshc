import { apiClient } from "./client";
import type { components } from "./schema";
import { validateOpenAPISchema } from "./validators.generated";

export type RunTargetCompatibility = components["schemas"]["RunTargetCompatibility"];

// 番号は更新の確認に添えるだけで、読めなければ「確認できなかった」と出す。届かないことの共通の通知は出さない。
const quietFailures = ["network_request_failed"] as const;

// readRunTargetCompatibility は、このマシンの sshc のリモートセッションの互換の番号と、最新のリリースの番号を読む。
// どのリモートセッションを選んでいても、このマシンのエンジンに尋ねる。番号が同じ相手としかつながらないので、
// つながっているリモートセッションの sshc の番号もこれと同じである。
export async function readRunTargetCompatibility(): Promise<RunTargetCompatibility> {
  return validateOpenAPISchema<RunTargetCompatibility>("RunTargetCompatibility", await apiClient.read("/api/v1/run-target-compatibility", { locallyHandledCodes: quietFailures }));
}
