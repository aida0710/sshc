import { useEffect, useState } from "react";
import type { ApiError } from "../api/client";

// useDismissibleDisconnection は、リモートセッションの接続が切れたことを言うモーダルを、ユーザーが閉じたかを持つ。
// 閉じたあとは、後ろに残した画面と会話を読める。つながったあとにもう一度切れたら、また出す。
export function useDismissibleDisconnection(runTarget: string | null, disconnection: ApiError | null): {
  // shown は、モーダルに出す断りである。切れていないか、閉じてあれば null。
  shown: ApiError | null;
  dismiss: () => void;
} {
  const [dismissedFor, setDismissedFor] = useState<string | null>(null);
  const disconnected = disconnection !== null;
  useEffect(() => {
    if (!disconnected) setDismissedFor(null);
  }, [disconnected, runTarget]);
  return {
    shown: dismissedFor !== null && dismissedFor === runTarget ? null : disconnection,
    dismiss: () => setDismissedFor(runTarget),
  };
}
