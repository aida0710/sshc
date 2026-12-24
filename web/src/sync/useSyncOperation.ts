import { useCallback, useState } from "react";
import { failureCode, failurePath } from "../api/client";
import type { Translate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import type { SyncResultView } from "./SyncResultCard";
import { useToast } from "../ui/useToast";

type Refusals = Readonly<Partial<Record<string, MessageKey>>>;
type Recover = (code: string) => Promise<boolean>;

// SyncFailurePlace は、操作を始めたボタンのある所。失敗は、そのボタンのすぐ下に出す。ダイアログの中の操作は、
// ダイアログを開いたボタンの所にする。開いているあいだはダイアログの中に出し、閉じたあとはそこに残る。
export type SyncFailurePlace =
  | "unlock"
  | "overview"
  | "autoSync"
  | "import"
  | "checkSetup"
  | "completeSetup"
  | "key"
  | "export"
  | "transfer"
  | "history";

// SyncFailure は、最後の操作が失敗した理由。
type SyncFailure = { place: SyncFailurePlace; message: string; code: string };

// SyncRunOptions is what a Sync operation does with its result and how it explains a refusal.
export type SyncRunOptions<T> = {
  place: SyncFailurePlace;
  // createsKey は、成功すると、1回だけ表示する暗号化キーができる操作か。
  createsKey?: boolean;
  apply: (value: T) => void;
  // failure is the message when no more specific one names the refusal.
  failure: string;
  // explain names a refusal the operation knows better than the shared table.
  explain?: (code: string) => string;
};

type SyncExecuteOptions<T> = SyncRunOptions<T> & {
  // recover handles a refusal itself (for example by reading the state again); true means handled.
  recover?: Recover;
};

export function useSyncOperation(
  t: Translate,
  refusals: Refusals,
  pathRefusals: Refusals,
) {
  const [resultView, setResultView] = useState<SyncResultView | null>(null);
  // 済んだ操作の結果（送信した、適用した）はトーストで知らせ、画面に出し続けない。
  const showToast = useToast();
  const [currentFailure, setCurrentFailure] = useState<SyncFailure | null>(null);
  // running は、返事を待っている操作。待っていなければ null。待つあいだも設定の欄は変えられるので、キーを作るかは
  // 始めたときに決める。
  const [running, setRunning] = useState<{ createsKey: boolean } | null>(null);

  const clearError = useCallback(() => setCurrentFailure(null), []);

  // engine がファイルを示した失敗は、そのパスを入れた文で説明する。
  function describeRefusal(
    code: string,
    path: string,
    failure: string,
  ): string {
    const namedWithPath = path === "" ? undefined : pathRefusals[code];
    if (namedWithPath !== undefined) return t(namedWithPath, { path });
    const named = refusals[code];
    return named === undefined ? failure : t(named);
  }

  async function execute<T>(operation: () => Promise<T>, options: SyncExecuteOptions<T>) {
    const { place, createsKey = false, apply, failure, explain, recover } = options;
    clearError();
    setRunning({ createsKey });
    try {
      apply(await operation());
    } catch (caught) {
      const code = failureCode(caught);
      if (recover !== undefined && (await recover(code))) return;
      setCurrentFailure({
        place,
        code,
        message: explain?.(code) || describeRefusal(code, failurePath(caught), failure),
      });
    } finally {
      setRunning(null);
    }
  }

  return {
    resultView,
    currentFailure,
    busy: running !== null,
    creatingKey: running?.createsKey === true,
    execute,
    clearError,
    showNotice: (message: string) => {
      if (message !== "") showToast(message, { tone: "success" });
    },
    showResult: setResultView,
  };
}
