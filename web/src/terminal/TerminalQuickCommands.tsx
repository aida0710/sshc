import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Icon } from "../ui/icons";
import type { TerminalSession } from "../api/terminalSessions";
import { failureCode } from "../api/client";
import { useTranslate } from "../i18n/context";
import type { Snippet } from "../snippets/api";
import { useEngineApis } from "../shell/engineApis";
import { commandSnippets } from "../snippets/snippetKind";
import { variablesFor } from "../snippets/snippetVariables";
import { clipboard } from "../ui/clipboard";
import { terminalCommandApi, type TerminalCommandApi, type TerminalCommandPreview, type TerminalCommandRequest } from "./commands/commandApi";
import { describeTerminalCommandFailure } from "./commands/terminalCommandProblem";
import { describeSnippetFailure } from "../snippets/snippetFailure";
import { useDismissibleLayer } from "../ui/useDismissibleLayer";
import { SnippetVariableInputs } from "../snippets/SnippetVariableInputs";
import { useSnippetInputCheck } from "../snippets/useSnippetInputCheck";
import { useSnippetInputsLostOnLock } from "../snippets/useSnippetInputsLostOnLock";
import { Button, Notice } from "../ui/surface";
import { codeBlock, control, hintText } from "../ui/form";
import { QuickCommandSnippetForm } from "./QuickCommandSnippetForm";
import { IconButton } from "../ui/IconButton";
import { PanelState } from "../ui/PanelState";
import { showNewestRowsOf } from "./terminalActions";

type Prepared = {
  command: string;
  preview: TerminalCommandPreview;
  request: TerminalCommandRequest;
};

export function TerminalQuickCommands({
  session,
  onClose,
  onCopied,
  onOpenSnippet,
  initialCommand = "",
  initialSnippetId = "",
  returnFocusRef,
  api = terminalCommandApi,
}: {
  session: TerminalSession;
  // api is the command API of the engine the session runs on (terminalCommandApiFor).
  api?: TerminalCommandApi;
  onClose: () => void;
  // コピーは画面に何も起きないので、閉じたあとに呼び手が「コピーしました」を出す。
  onCopied: () => void;
  // onOpenSnippet は、スニペットを Snippets の画面で開く。説明と変数の型は、そこで変える。
  onOpenSnippet?: ((id: string) => void) | undefined;
  // initialCommand は、パネルを開いたときにターミナルで選んでいた文字である。新しいスニペットのコマンドは、ここから始める。
  initialCommand?: string;
  // initialSnippetId は、開いたときに選んでおくスニペットである。無ければ一覧の先頭を選ぶ。
  initialSnippetId?: string;
  returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const t = useTranslate();
  // スニペットは、ターミナルを動かしているエンジン（選んでいるリモートセッション）のもの。
  const { snippets: snippetsApi } = useEngineApis();
  const panel = useRef<HTMLDivElement>(null);
  const [snippets, setSnippets] = useState<Snippet[]>([]);
  const [selectedId, setSelectedId] = useState(initialSnippetId);
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [loading, setLoading] = useState(true);
  // running は、待っている操作。押したボタンだけを busy にし、ほかは押せなくする。
  const [running, setRunning] = useState<"save" | "insertSnippet" | "prepare" | "copy" | "insert" | "run" | null>(null);
  const busy = loading || running !== null;
  const [problem, setProblem] = useState("");
  const [adding, setAdding] = useState(false);
  const [snippetSaved, setSnippetSaved] = useState(false);
  const selected = useMemo(
    () => snippets.find((snippet) => snippet.id === selectedId) ?? null,
    [selectedId, snippets],
  );
  const { inputErrors, stopForInputs } = useSnippetInputCheck({ snippetId: selectedId, variables: selected?.variables ?? [], inputs, containerRef: panel });
  useSnippetInputsLostOnLock(selected?.variables ?? [], inputs);

  // 表示の言語を変えると読み直すので、選んでいたスニペットは残す。
  useEffect(() => {
    let active = true;
    void snippetsApi
      .library()
      .then((library) => {
        if (!active) return;
        const commands = commandSnippets(library.snippets);
        setSnippets(commands);
        setSelectedId((current) => commands.some((snippet) => snippet.id === current) ? current : commands[0]?.id ?? "");
      })
      .catch(() => active && setProblem(t("snippets.loadFailed")))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [snippetsApi, t]);

  // キーボードで「…」から開いた人がパネルへ入れるように、開いたらパネルへフォーカスを
  // 移し、Tab をパネルの中で回す。外へ出すと xterm が Tab をシェルへ送ってしまい、
  // 戻る道がない。スニペットの select は読み込みの後に出るので、最初の行き先は
  // 描画直後からあるパネル自身にする。
  useDismissibleLayer({
    open: true,
    containerRefs: [panel],
    onDismiss: onClose,
    initialFocusRef: panel,
    trapFocus: true,
    ...(returnFocusRef === undefined ? {} : { returnFocusRef }),
  });

  useEffect(() => {
    setPrepared(null);
  }, [session.id, session.startedAt, session.state]);

  function invalidate(nextInputs = inputs) {
    setInputs(nextInputs);
    setPrepared(null);
    setProblem("");
  }

  // コマンドに書いた {{name}} は、必須の文字列の変数として定義する。sshcエンジンは、定義に無い変数のある
  // コマンドを断る。型を変えるのは Snippets の画面で行う。
  async function addSnippet({ name, command }: { name: string; command: string }) {
    if (busy) return;
    setRunning("save");
    setProblem("");
    try {
      const saved = await snippetsApi.create({
        name,
        command,
        description: "",
        variables: variablesFor(command, []),
      });
      setSnippets((current) => [saved, ...current]);
      setSelectedId(saved.id);
      invalidate({});
      setAdding(false);
      setSnippetSaved(true);
    } catch (error) {
      setProblem(describeSnippetFailure(t, error));
    } finally {
      setRunning(null);
    }
  }

  function commandForSession(preview: TerminalCommandPreview): string {
    const target =
      preview.targets.find((item) => item.sessionId === session.id) ??
      preview.targets[0];
    if (target === undefined || target.command === "")
      throw new Error("invalid_response");
    return target.command;
  }

  function requestFor(snippet: Snippet): TerminalCommandRequest {
    return {
      snippetId: snippet.id,
      inputs,
      targets: [{ targetId: session.id, sessionId: session.id }],
    };
  }

  // dispatch は確かめたコマンドをセッションへ送る。送ったものはターミナルの入力を通らないので、上へスクロールして
  // いれば一番下へ戻し、返事の出る最後の行を見せる。
  async function dispatch(confirmed: TerminalCommandPreview, request: TerminalCommandRequest, submit: boolean) {
    await api.dispatch(confirmed, request, submit);
    showNewestRowsOf(session.id);
  }

  // A snippet with no variables is the text on the panel, so inserting it asks nothing more. It only reaches the
  // input line and runs nothing; running is still confirmed. The engine still reviews the command, so one with a
  // line break is refused here as it is after a review.
  async function insertSnippet() {
    if (selected === null || busy) return;
    setRunning("insertSnippet");
    setProblem("");
    try {
      const request = requestFor(selected);
      const preview = await api.preview({ ...request, issueAction: false });
      const confirmed = await api.preview({
        ...request,
        issueAction: true,
        submit: false,
        expectedReviewEvidence: preview.reviewEvidence,
      });
      await dispatch(confirmed, request, false);
      onClose();
    } catch (error) {
      setProblem(describeTerminalCommandFailure(t, error));
    } finally {
      setRunning(null);
    }
  }

  async function prepare() {
    if (selected === null || busy) return;
    setProblem("");
    if (stopForInputs(selected.variables)) return;
    setRunning("prepare");
    try {
      const request = requestFor(selected);
      const preview = await api.preview({
        ...request,
        issueAction: false,
      });
      setPrepared({ command: commandForSession(preview), preview, request });
    } catch (error) {
      setProblem(describeTerminalCommandFailure(t, error));
      setPrepared(null);
    } finally {
      setRunning(null);
    }
  }

  async function copyPrepared() {
    if (prepared === null) return;
    const current = prepared;
    setRunning("copy");
    try {
      await clipboard.writeText(await revealPrepared());
      onClose();
      onCopied();
    } catch (error) {
      if (failureCode(error) === "terminal_command_preview_changed") {
        await handleActionFailure(error, current);
      } else {
        setProblem(t("terminal.clipboardRefused"));
      }
    } finally {
      setRunning(null);
    }
  }

  async function revealPrepared(): Promise<string> {
    if (prepared === null) throw new Error("invalid_response");
    const revealed = await api.preview({
      ...prepared.request,
      revealCommand: true,
      issueAction: false,
      expectedReviewEvidence: prepared.preview.reviewEvidence,
    });
    return commandForSession(revealed);
  }

  async function insertPrepared() {
    if (prepared === null) return;
    const current = prepared;
    setRunning("insert");
    setProblem("");
    try {
      const confirmed = await api.preview({
        ...current.request,
        issueAction: true,
        submit: false,
        expectedReviewEvidence: current.preview.reviewEvidence,
      });
      await dispatch(confirmed, current.request, false);
      onClose();
    } catch (error) {
      await handleActionFailure(error, current);
    } finally {
      setRunning(null);
    }
  }

  async function runPrepared() {
    if (prepared === null) return;
    const current = prepared;
    setRunning("run");
    setProblem("");
    try {
      const confirmed = await api.preview({
        ...current.request,
        issueAction: true,
        submit: true,
        expectedReviewEvidence: current.preview.reviewEvidence,
      });
      await dispatch(confirmed, current.request, true);
      onClose();
    } catch (error) {
      await handleActionFailure(error, current);
    } finally {
      setRunning(null);
    }
  }

  async function handleActionFailure(error: unknown, current: Prepared) {
    const code = failureCode(error);
    if (code !== "terminal_command_preview_changed") {
      setProblem(describeTerminalCommandFailure(t, error));
      return;
    }
    try {
      const preview = await api.preview({
        ...current.request,
        issueAction: false,
      });
      setPrepared({
        command: commandForSession(preview),
        preview,
        request: current.request,
      });
      setProblem(t("terminal.quickCommandChanged"));
    } catch (refreshError) {
      setPrepared(null);
      setProblem(describeTerminalCommandFailure(t, refreshError));
    }
  }

  const hasNoVariables = selected !== null && selected.variables.length === 0;

  return (
    <div
      ref={panel}
      role="dialog"
      aria-label={t("terminal.quickCommands")}
      tabIndex={-1}
      className="focus:outline-none absolute right-2 top-11 z-30 flex max-h-[min(32rem,calc(var(--app-viewport-height,100dvh)-4rem))] w-[min(24rem,calc(100vw-1rem))] mobile-layout:top-[3.375rem] flex-col gap-3 overflow-auto rounded-lg border border-line bg-card p-3 shadow-float"
    >
      <div className="flex items-center gap-2">
        <h3 className="grow text-sm font-semibold">
          {t("terminal.quickCommands")}
        </h3>
        <IconButton label={t("terminal.quickCommandsClose")} size="panel" onClick={onClose}>
          <Icon name="close" className="size-3.5" />
        </IconButton>
      </div>
      {problem === "" ? null : <Notice tone="danger" compact>{problem}</Notice>}
      {snippetSaved ? (
        <Notice compact>{t("terminal.quickCommandSaved")}</Notice>
      ) : null}
      {adding ? (
        <QuickCommandSnippetForm
          initialCommand={initialCommand}
          saving={running === "save"}
          disabled={busy}
          onSave={(snippet) => void addSnippet(snippet)}
          onCancel={() => setAdding(false)}
        />
      ) : (
        <Button className="self-start" onClick={() => {
          setSnippetSaved(false);
          setAdding(true);
        }}>
          {t("snippets.new")}
        </Button>
      )}
      {busy && snippets.length === 0 ? (
        <PanelState layout="line" tone="loading" title={t("palette.loading")} />
      ) : snippets.length === 0 ? (
        <p className={hintText}>{t("snippets.empty")}</p>
      ) : (
        <>
          <label className="text-xs text-ink-muted">
            {t("workspace.savedSnippet")}
            <select
              value={selectedId}
              onChange={(event) => {
                setSelectedId(event.target.value);
                invalidate({});
              }}
              className={`mt-1 block ${control}`}
            >
              {snippets.map((snippet) => (
                <option key={snippet.id} value={snippet.id}>
                  {snippet.name}
                </option>
              ))}
            </select>
          </label>
          {selected?.description ? (
            <p className={hintText}>{selected.description}</p>
          ) : null}
          {selected === null || onOpenSnippet === undefined ? null : (
            <Button small className="self-start" onClick={() => {
              onOpenSnippet(selected.id);
              onClose();
            }}>
              {t("terminal.quickCommandEditInSnippets")}
            </Button>
          )}
          {selected === null ? null : (
            <SnippetVariableInputs
              variables={selected.variables}
              inputs={inputs}
              inputErrors={inputErrors}
              onChange={invalidate}
            />
          )}
          {prepared === null ? (
            <>
              {hasNoVariables ? <pre className={`max-h-32 whitespace-pre-wrap ${codeBlock}`}>{selected.command}</pre> : null}
              <div className="flex flex-wrap gap-2">
                {hasNoVariables ? (
                  <Button kind="primary" busy={running === "insertSnippet"} busyLabel={t("busy.inserting")} disabled={busy} onClick={() => void insertSnippet()}>
                    {t("terminal.quickCommandInsert")}
                  </Button>
                ) : null}
                <Button busy={running === "prepare"} busyLabel={t("busy.checking")} disabled={busy || selected === null} onClick={() => void prepare()}>
                  {t("snippets.preview")}
                </Button>
              </div>
            </>
          ) : (
            <>
              <pre className={`max-h-32 whitespace-pre-wrap ${codeBlock}`}>
                {prepared.command}
              </pre>
              <p className="text-2xs leading-4 text-ink-muted">
                {t("terminal.quickCommandContextWarning")}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button busy={running === "insert"} busyLabel={t("busy.inserting")} disabled={busy} onClick={() => void insertPrepared()}>
                  {t("terminal.quickCommandInsert")}
                </Button>
                <Button kind="primary" busy={running === "run"} busyLabel={t("busy.running")} disabled={busy} onClick={() => void runPrepared()}>
                  {t("terminal.quickCommandRun")}
                </Button>
                <Button busy={running === "copy"} busyLabel={t("busy.copying")} disabled={busy} onClick={() => void copyPrepared()}>
                  {t("terminal.quickCommandCopy")}
                </Button>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
