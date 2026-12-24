import { useCallback, useEffect, useRef, useState } from "react";
import {
  apiClient,
  failureCode,
  whenLocked,
  whenRequestFailed,
  whenSessionEnded,
  whenSessionRefused,
  type HealthResponse,
  type RequestFailureDiagnostic,
} from "../api/client";
import { runsInAndroidApp } from "../android/native";
import type { PasswordVaultStatus } from "../api/vault";
import { sessionExpired, type SessionState } from "./bootstrap";
import { confirmRegistrationOnceSaved } from "./confirmRegistration";
import { reenterSession } from "./sessionReentry";
import { holdDraftsForLock, type InputLeftOut } from "../routing/draftsAcrossLock";
import { forgetAllComposerDrafts, hasComposerDrafts } from "../terminal/composerDrafts";
import {
  announceVaultLocked,
  announceVaultUnlocked,
  observeVaultLocked,
  observeVaultUnlocked,
} from "../secrets/vaultLockSignal";

export type AppSessionPhase =
  "starting" | "locked" | "ready" | "session-ended" | "error";

export type VaultRecheckPhase = "idle" | "checking" | "retrying";

type UseAppSessionOptions = Readonly<{
  bootstrap: () => Promise<SessionState>;
  health: () => Promise<HealthResponse>;
  vault: () => Promise<PasswordVaultStatus>;
}>;

export const vaultStatePollIntervalMs = 15_000;

// holdInputForLock は、残せる下書きを残し、ロックで消える入力を返す。入力欄の書きかけの文は、開いていないセッションの
// 分も消えるので、開いている画面が伝えた入力とは別に確かめる。
function holdInputForLock(): InputLeftOut {
  const leftOut = holdDraftsForLock();
  return hasComposerDrafts() ? "changes" : leftOut;
}

export function useAppSession({
  bootstrap,
  health,
  vault,
}: UseAppSessionOptions) {
  const [state, setState] = useState<AppSessionPhase>("starting");
  const [vaultRecheck, setVaultRecheck] = useState<VaultRecheckPhase>("idle");
  const [failure, setFailure] = useState("");
  // サインアウトしたのに、このブラウザの登録をエンジンから消せなかった理由の code。
  const [keptRegistration, setKeptRegistration] = useState("");
  // 直前のロックで、残せずに消えた、保存していない入力。
  const [discardedByLock, setDiscardedByLock] = useState<InputLeftOut>("nothing");
  const [vaultExists, setVaultExists] = useState(false);
  const [passwordless, setPasswordless] = useState(false);
  // The check below reads this when the page comes back; its effect lives as long as the app is ready.
  const passwordlessNow = useRef(passwordless);
  passwordlessNow.current = passwordless;
  // The lock screen needs the engine's minimum to create a vault. It is an
  // engine constant, so the status read at start is enough.
  const [minPassphraseLength, setMinPassphraseLength] = useState<number | undefined>(undefined);
  const [version, setVersion] = useState("");
  // セッションが切れたときに入り直す処理が、読み込んだときのエンジンと比べるために読む。
  const openedVersion = useRef(version);
  openedVersion.current = version;
  const [requestFailure, setRequestFailure] =
    useState<RequestFailureDiagnostic | null>(null);
  const [vaultMigration, setVaultMigration] = useState<{
    from: number;
    to: number;
  } | null>(null);
  // このブラウザを登録できないまま入ったことは、ロック画面の失敗に紛れないよう、アプリを開いてから一度だけ知らせる。
  // Android のアプリは起動のたびに新しい URL で入り、登録が無くても困らないので知らせない。
  const unregistered = useRef<RequestFailureDiagnostic | null>(null);
  const showUnregistered = useCallback(() => {
    if (unregistered.current !== null) setRequestFailure(unregistered.current);
    unregistered.current = null;
  }, []);

  useEffect(() => {
    let active = true;
    void bootstrap()
      .then((sessionState) => {
        if (!active) return null;
        apiClient.setCSRF(sessionState.csrfToken);
        if (sessionState.replacedRegistration !== undefined) confirmRegistrationOnceSaved(sessionState.replacedRegistration);
        if (sessionState.registrationFailure !== undefined && !runsInAndroidApp()) {
          unregistered.current = { code: sessionState.registrationFailure, status: 200, method: "POST", path: "/api/v1/session/bootstrap" };
        }
        return health();
      })
      .then((result) => {
        if (!active || result === null) return null;
        setVersion(result.version);
        return vault();
      })
      .then((status) => {
        if (!active || status === null) return;
        setVaultExists(status.exists);
        setPasswordless(status.passwordless ?? false);
        setMinPassphraseLength(status.minPassphraseLength);
        setState(status.unlocked ? "ready" : "locked");
        if (status.unlocked) showUnregistered();
      })
      .catch((reason: unknown) => {
        console.error("sshc could not start its session", reason);
        if (!active) return;
        const code = failureCode(reason);
        if (
          (reason instanceof Error && reason.message === sessionExpired) ||
          code === "session_required" ||
          code === "invalid_session" ||
          code === "invalid_csrf"
        ) {
          setState("session-ended");
          return;
        }
        setFailure(reason instanceof Error ? reason.message : String(reason));
        setState("error");
      });

    return () => {
      active = false;
      apiClient.clear();
    };
  }, [bootstrap, health, vault, showUnregistered]);

  useEffect(() => {
    if (state !== "locked" || !vaultExists) return;
    let active = true;
    void vault().then((status) => {
      if (active) setPasswordless(status.passwordless ?? false);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [state, vaultExists, vault]);

  const stateNow = useRef(state);
  stateNow.current = state;

  // チャットなどに打ちかけた文には、シークレットが入ることがある。ロックしたとき、セッションが終わったとき、ロックされた
  // まま読み込み直したときのどれでも、残っているものを消す。
  useEffect(() => {
    if (state === "locked" || state === "session-ended") forgetAllComposerDrafts();
  }, [state]);

  // closeForLock は、開いている画面を閉じてロック画面にする。
  const closeForLock = useCallback(() => {
    if (stateNow.current === "ready") setDiscardedByLock(holdInputForLock());
    stateNow.current = "locked";
    setState("locked");
  }, []);

  const lock = useCallback(() => {
    // The screen that creates a vault is locked too, and what it saves (the language) is refused: that says nothing
    // about a vault existing, and the screen stays as it is.
    if (stateNow.current === "locked") return;
    setVaultExists(true);
    closeForLock();
    announceVaultLocked();
  }, [closeForLock]);

  useEffect(() => {
    whenLocked(lock);
    const stopObserving = observeVaultLocked(() => {
      setVaultExists(true);
      closeForLock();
    });
    return () => {
      whenLocked(null);
      stopObserving();
    };
  }, [lock, closeForLock]);

  useEffect(() => {
    if (state !== "ready") return;
    let active = true;
    let checking = false;
    let holdUntilChecked = false;
    const checkVaultState = async (failClosed = false) => {
      if (failClosed) {
        holdUntilChecked = true;
        // Coming back again before a retry has succeeded confirms nothing, so what a failed check hid stays hidden.
        setVaultRecheck((phase) => (phase === "retrying" ? phase : "checking"));
      }
      if (checking) return;
      checking = true;
      try {
        const status = await vault();
        if (!active) return;
        setPasswordless(status.passwordless ?? false);
        if (!status.unlocked) {
          setVaultExists(status.exists);
          closeForLock();
          announceVaultLocked();
          return;
        }
        if (holdUntilChecked) {
          holdUntilChecked = false;
          setVaultRecheck("idle");
        }
      } catch {
        if (active && holdUntilChecked) setVaultRecheck("retrying");
      } finally {
        checking = false;
      }
    };
    const interval = window.setInterval(
      () => void checkVaultState(),
      vaultStatePollIntervalMs,
    );
    const checkWhenVisible = () => {
      // The engine never locks a passwordless vault by itself, so coming back has nothing to wait for.
      if (document.visibilityState === "visible") void checkVaultState(!passwordlessNow.current);
    };
    const checkWhenFocused = () => {
      if (document.visibilityState === "visible") void checkVaultState();
    };
    document.addEventListener("visibilitychange", checkWhenVisible);
    window.addEventListener("focus", checkWhenFocused);
    return () => {
      active = false;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", checkWhenVisible);
      window.removeEventListener("focus", checkWhenFocused);
    };
  }, [state, vault, closeForLock]);

  useEffect(() => {
    whenSessionRefused(() => reenterSession({ openedVersion: openedVersion.current, health }));
    return () => whenSessionRefused(null);
  }, [health]);

  useEffect(() => {
    whenSessionEnded(({ keptRegistration: kept = "", reentryFailure }) => {
      if (reentryFailure !== undefined) {
        setFailure(reentryFailure);
        setState("error");
        return;
      }
      setKeptRegistration(kept);
      setState("session-ended");
    });
    return () => whenSessionEnded(null);
  }, []);

  useEffect(() => {
    whenRequestFailed(setRequestFailure);
    return () => whenRequestFailed(null);
  }, []);

  const markVaultExists = useCallback(() => setVaultExists(true), []);
  const enterReady = useCallback((status?: PasswordVaultStatus) => {
    // ロック画面で起きた失敗は、ロック画面が説明し終えている。開いた画面に古い知らせを残さない。
    if (stateNow.current === "locked") {
      setRequestFailure(null);
      showUnregistered();
    }
    setPasswordless(status?.passwordless ?? false);
    if (
      typeof status?.migratedFromVersion === "number" &&
      typeof status.migratedToVersion === "number"
    ) {
      setVaultMigration({
        from: status.migratedFromVersion,
        to: status.migratedToVersion,
      });
    }
    setVaultExists(true);
    setVaultRecheck("idle");
    setState("ready");
  }, [showUnregistered]);
  const openVault = useCallback((status?: PasswordVaultStatus) => {
    // 開いている画面も、マスターパスワードを変えたときなどにここを通る。ほかのタブに知らせるのは、ロックを
    // 解除したときだけである。
    if (stateNow.current === "locked") announceVaultUnlocked();
    enterReady(status);
  }, [enterReady]);

  // ほかのタブ、別のブラウザ、CLIでロックを解除しても、このタブはロック画面のままになる。ほかのタブの知らせと、
  // 画面に戻ったことをきっかけに、エンジンに確かめて、解除されていれば開く。
  useEffect(() => {
    if (state !== "locked") return;
    let active = true;
    const openIfUnlocked = () => {
      void vault().then((status) => {
        if (active && status.unlocked) enterReady(status);
      }).catch(() => undefined);
    };
    const checkWhenVisible = () => {
      if (document.visibilityState === "visible") openIfUnlocked();
    };
    const stopObserving = observeVaultUnlocked(openIfUnlocked);
    document.addEventListener("visibilitychange", checkWhenVisible);
    window.addEventListener("focus", checkWhenVisible);
    return () => {
      active = false;
      stopObserving();
      document.removeEventListener("visibilitychange", checkWhenVisible);
      window.removeEventListener("focus", checkWhenVisible);
    };
  }, [state, vault, enterReady]);

  return {
    state,
    vaultRecheck,
    failure,
    keptRegistration,
    discardedByLock,
    vaultExists,
    passwordless,
    minPassphraseLength,
    version,
    requestFailure,
    vaultMigration,
    lock,
    markVaultExists,
    openVault,
    clearRequestFailure: () => setRequestFailure(null),
    clearVaultMigration: () => setVaultMigration(null),
  };
}
