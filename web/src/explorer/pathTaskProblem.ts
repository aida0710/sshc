import type { Problem } from "../api/client";
import type { Translate } from "../i18n/context";
import { saveProblemMessage } from "../ui/saveProblemMessage";
import type { ConfigPathTask } from "./ConfigPathForm";

// pathTaskProblem は、パスを入れて行う操作が断られた理由のうち、その欄の下に出す文を返す。ファイルの違いや設定の
// 診断と一緒に見せる断りは、欄の下には出せないので null を返す。
export function pathTaskProblem(t: Translate, task: ConfigPathTask, problem: Problem): string | null {
  // 新しいファイルの保存が競合するのは、作るあいだに、ほかのプログラムが同じパスへファイルを置いたときである。
  if (task === "createFile" && problem.code === "config_conflict") return t("refusal.destination_exists");
  if (problem.conflict !== undefined || problem.diagnostics !== undefined) return null;
  return saveProblemMessage(problem, t);
}
