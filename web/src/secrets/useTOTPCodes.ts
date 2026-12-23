import { useCallback, useEffect, useRef, useState } from "react";
import type { CredentialsApi, TOTPCodeSet } from "../api/credentials";

// secondMs は、残りの秒数を描き直す間隔である。
const secondMs = 1_000;

export type TOTPCodes =
  | { state: "loading" }
  | { state: "failed"; retry: () => void }
  | { state: "ready"; codes: TOTPCodeSet; remainingSeconds: number };

type DatedCodes = Readonly<{ codes: TOTPCodeSet; expiresAt: number }>;

// useTOTPCodes asks the engine for a saved one-time password's codes and counts down the seconds the current
// one has left, asking again when it runs out. The seed never leaves the engine; only the codes come back.
//
// 残りは、コードが切れる時刻と今の時刻の差で数える。タイマーはマシンのスリープや隠れたタブで止まるので、
// 動いた回数で数えると、切れたコードを有効なものとして出し続ける。
export function useTOTPCodes(name: string, api: Pick<CredentialsApi, "totpCodes">): TOTPCodes {
  const [dated, setDated] = useState<DatedCodes | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [failed, setFailed] = useState(false);
  const loading = useRef(false);

  const reload = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    // 切れる時刻は、応答が届いた時刻ではなく要求を送った時刻から数える。待つあいだにスリープしても、
    // 切れたコードを有効なものとして扱わない。
    const requestedAt = Date.now();
    try {
      const codes = await api.totpCodes(name);
      setDated({ codes, expiresAt: requestedAt + codes.remainingSeconds * secondMs });
      setNow(Date.now());
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      loading.current = false;
    }
  }, [api, name]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (dated === null || failed) return;
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= dated.expiresAt) void reload();
    }, secondMs);
    return () => window.clearInterval(timer);
  }, [dated, failed, reload]);

  useEffect(() => {
    const refreshOnReturn = () => {
      if (document.visibilityState !== "visible") return;
      const current = Date.now();
      setNow(current);
      if (failed || (dated !== null && current >= dated.expiresAt)) void reload();
    };
    document.addEventListener("visibilitychange", refreshOnReturn);
    window.addEventListener("focus", refreshOnReturn);
    return () => {
      document.removeEventListener("visibilitychange", refreshOnReturn);
      window.removeEventListener("focus", refreshOnReturn);
    };
  }, [dated, failed, reload]);

  if (failed) return { state: "failed", retry: () => void reload() };
  // ふだんの切り替わりでは、次のコードが1目盛りのうちに届くので、前のコードを出したまま待つ。
  // それより古いコードは、使っても断られるので出さない。
  if (dated === null || now - dated.expiresAt > secondMs) return { state: "loading" };
  return { state: "ready", codes: dated.codes, remainingSeconds: Math.max(0, Math.ceil((dated.expiresAt - now) / secondMs)) };
}
