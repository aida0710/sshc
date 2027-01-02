import { useEffect, useMemo, useRef, useState } from "react";
import { showNewestRowsOf } from "../terminalActions";
import { useTranslate } from "../../i18n/context";
import type { Snippet } from "../../snippets/api";
import { useEngineApis } from "../../shell/engineApis";
import { commandSnippets } from "../../snippets/snippetKind";
import { describeTerminalCommandFailure, terminalCommandProblemText } from "./terminalCommandProblem";
import { Button, Notice, Segmented } from "../../ui/surface";
import { ModalShell } from "../../ui/ModalShell";
import { codeBlock, control, hintText } from "../../ui/form";
import { SnippetVariableInputs } from "../../snippets/SnippetVariableInputs";
import { useSnippetInputCheck } from "../../snippets/useSnippetInputCheck";
import { useSnippetInputsLostOnLock } from "../../snippets/useSnippetInputsLostOnLock";
import {
  terminalCommandApi,
  type TerminalCommandApi,
  type TerminalCommandDispatch,
  type TerminalCommandPreview,
  type TerminalCommandRequest,
} from "./commandApi";
import { literalTextEntry } from "../../ui/softKeyboard";
import { DialogHeading } from "../../ui/DialogHeading";
import { DialogScrollBody } from "../../ui/DialogScrollBody";

export type WorkspaceCommandTarget = {
  targetId: string;
  sessionId?: string;
  alias: string;
  title: string;
  paneNumber: number;
  connected: boolean;
  state: string;
};

type Prepared = {
  preview: TerminalCommandPreview;
  request: TerminalCommandRequest;
};

export function WorkspaceCommandCenter({
  paneTargets,
  onClose,
  api = terminalCommandApi,
}: {
  paneTargets: WorkspaceCommandTarget[];
  onClose: () => void;
  // api is the command API of the engine the sessions run on (terminalCommandApiFor).
  api?: TerminalCommandApi;
}) {
  const t = useTranslate();
  // スニペットは、ターミナルを動かしているエンジン（選んでいるリモートセッション）のもの。
  const { snippets: snippetsApi } = useEngineApis();
  const [source, setSource] = useState<"command" | "snippet">("command");
  const [command, setCommand] = useState("");
  const [snippets, setSnippets] = useState<Snippet[]>([]);
  const [snippetId, setSnippetId] = useState("");
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [dispatch, setDispatch] = useState<TerminalCommandDispatch | null>(
    null,
  );
  const [problem, setProblem] = useState("");
  // running は、待っている操作（下見を作る、送る）。押したボタンだけを busy にする。
  const [running, setRunning] = useState<"preview" | "send" | null>(null);
  const busy = running !== null;
  const operationSequence = useRef(0);
  const closeButton = useRef<HTMLButtonElement>(null);

  const selectedSnippet = useMemo(
    () => snippets.find((item) => item.id === snippetId) ?? null,
    [snippetId, snippets],
  );
  const sourcePane = useRef<HTMLDivElement>(null);
  const { inputErrors, stopForInputs } = useSnippetInputCheck({ snippetId, variables: selectedSnippet?.variables ?? [], inputs, containerRef: sourcePane });
  useSnippetInputsLostOnLock(selectedSnippet?.variables ?? [], inputs);
  const targets = useMemo(
    () =>
      paneTargets.filter(
        (target): target is WorkspaceCommandTarget & { sessionId: string } =>
          target.connected && target.sessionId !== undefined,
      ),
    [paneTargets],
  );
  // タイトルは含めない。プログラムが書き換え続けるので、送信先が変わっていなくても確認した内容が消えるためである。
  const targetFingerprint = paneTargets
    .map(
      (target) =>
        `${target.targetId}\u0000${target.sessionId ?? ""}\u0000${target.alias}\u0000${target.connected}\u0000${target.state}`,
    )
    .join("\u0001");

  useEffect(() => {
    void snippetsApi
      .library()
      .then((library) => {
        const commands = commandSnippets(library.snippets);
        setSnippets(commands);
        setSnippetId((current) => current || commands[0]?.id || "");
      })
      .catch(() => setProblem(t("snippets.loadFailed")));
  }, [snippetsApi, t]);

  useEffect(() => {
    operationSequence.current += 1;
    setPrepared(null);
    setDispatch(null);
    setRunning(null);
  }, [targetFingerprint]);

  function invalidate() {
    operationSequence.current += 1;
    setPrepared(null);
    setDispatch(null);
    setProblem("");
    setRunning(null);
  }

  function request(): TerminalCommandRequest | null {
    const executionTargets = targets.map(({ targetId, sessionId }) => ({
      targetId,
      sessionId,
    }));
    if (executionTargets.length === 0) return null;
    if (source === "command")
      return command.trim() === ""
        ? null
        : { command, targets: executionTargets, inputs: {} };
    return snippetId === ""
      ? null
      : { snippetId, targets: executionTargets, inputs };
  }

  async function makePreview() {
    const next = request();
    if (next === null) return;
    setProblem("");
    if (source === "snippet" && stopForInputs(selectedSnippet?.variables ?? [])) return;
    const operation = ++operationSequence.current;
    setRunning("preview");
    setDispatch(null);
    try {
      const nextPreview = await api.preview(next);
      if (operationSequence.current === operation)
        setPrepared({ request: next, preview: nextPreview });
    } catch (error) {
      if (operationSequence.current === operation)
        setProblem(describeTerminalCommandFailure(t, error));
    } finally {
      if (operationSequence.current === operation) setRunning(null);
    }
  }

  async function run() {
    if (prepared === null) return;
    const operation = ++operationSequence.current;
    setRunning("send");
    setProblem("");
    try {
      const nextDispatch = await api.dispatch(
        prepared.preview,
        prepared.request,
      );
      // 送ったものはターミナルの入力を通らないので、宛先のターミナルを一番下へ戻し、返事を見えるようにする。
      for (const target of prepared.request.targets) showNewestRowsOf(target.sessionId);
      if (operationSequence.current === operation) {
        setDispatch(nextDispatch);
        setPrepared(null);
      }
    } catch (error) {
      if (operationSequence.current === operation)
        setProblem(describeTerminalCommandFailure(t, error));
    } finally {
      if (operationSequence.current === operation) setRunning(null);
    }
  }

  function targetLabel(target: {
    targetId: string;
    alias: string;
    title: string;
  }): string {
    const pane = paneTargets.find((item) => item.targetId === target.targetId);
    const suffix =
      pane === undefined
        ? ""
        : ` · ${t("workspace.paneNumber", { number: pane.paneNumber })}`;
    return `${target.alias} · ${target.title}${suffix}`;
  }

  return (
    <ModalShell
      labelledBy="workspace-command-heading"
      onDismiss={onClose}
      // 実行中に閉じると、どのペインへ届いたかを確かめられないので、終わるまで閉じない。
      dismissible={!busy}
      initialFocusRef={closeButton}
      layout="bands"
      panelClassName="max-h-[90vh] w-full max-w-5xl"
    >
      <DialogHeading id="workspace-command-heading" placement="band" heading={t("workspace.broadcastHeading")}
        description={t("workspace.broadcastDescription")} close={{ onClose, disabled: busy, ref: closeButton }} />
      <DialogScrollBody className="gap-3">
        {problem === "" ? null : <Notice tone="danger" compact>{problem}</Notice>}
        <div className="grid gap-3 lg:grid-cols-[minmax(18rem,0.9fr)_minmax(20rem,1.1fr)]">
          <div ref={sourcePane} className="flex min-w-0 flex-col gap-3">
            <Segmented
              label={t("workspace.commandSource")}
              value={source}
              options={[
                { value: "command", label: t("workspace.adHocCommand") },
                { value: "snippet", label: t("workspace.savedSnippet") },
              ]}
              onChange={(value) => {
                setSource(value);
                setInputs({});
                invalidate();
              }}
            />
            {source === "command" ? (
              <label className="text-xs text-ink-muted">
                {t("workspace.command")}
                <textarea {...literalTextEntry}
                  rows={3}
                  value={command}
                  onChange={(event) => {
                    setCommand(event.target.value);
                    invalidate();
                  }}
                  // oxlint-disable-next-line sshc/no-literal-ui-text -- コマンドの入力例で、どの言語でも同じ
                  placeholder="uname -a"
                  className={`mt-1 block font-mono ${control}`}
                />
              </label>
            ) : (
              <>
                <label className="text-xs text-ink-muted">
                  {t("workspace.savedSnippet")}
                  <select
                    value={snippetId}
                    onChange={(event) => {
                      setSnippetId(event.target.value);
                      setInputs({});
                      invalidate();
                    }}
                    className={`mt-1 block ${control}`}
                  >
                    <option value="">{t("workspace.chooseSnippet")}</option>
                    {snippets.map((snippet) => (
                      <option key={snippet.id} value={snippet.id}>
                        {snippet.name}
                      </option>
                    ))}
                  </select>
                </label>
                {selectedSnippet === null ? null : (
                  <code className={`whitespace-pre-wrap ${codeBlock}`}>
                    {selectedSnippet.command}
                  </code>
                )}
                {selectedSnippet === null ? null : (
                  <SnippetVariableInputs
                    variables={selectedSnippet.variables}
                    inputs={inputs}
                    inputErrors={inputErrors}
                    onChange={(next) => {
                      setInputs(next);
                      invalidate();
                    }}
                  />
                )}
              </>
            )}
          </div>
          <div className="flex min-w-0 flex-col gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs font-medium">
                {t("workspace.targetMode")}
              </span>
              <span className="text-xs text-ink-muted">
                {t("workspace.targetCount", { count: targets.length })}
              </span>
            </div>
            <div className="grid max-h-36 grid-cols-1 gap-1 overflow-auto sm:grid-cols-2">
              {paneTargets.map((target) => (
                <div
                  key={target.targetId}
                  className={`rounded-md border border-line px-2 py-1 text-xs ${target.connected ? "" : "opacity-60"}`}
                >
                  <span className="font-name font-medium">{target.alias}</span>
                  <span className="ml-2 text-ink-muted">
                    {target.title} ·{" "}
                    {t("workspace.paneNumber", { number: target.paneNumber })}
                  </span>
                  {target.connected ? null : (
                    <span className="ml-2 text-notice-ink">
                      {t("workspace.targetSkipped", { state: target.state })}
                    </span>
                  )}
                </div>
              ))}
            </div>
            <p className="text-xs leading-5 text-ink-muted">
              {t("workspace.executionNotice")}
            </p>
            <Button
              className="self-start"
              busy={running === "preview"}
              busyLabel={t("busy.checking")}
              disabled={busy || request() === null}
              onClick={() => void makePreview()}
            >
              {t("snippets.preview")}
            </Button>
          </div>
        </div>
        {prepared === null ? null : (
          <section className="rounded-inset border border-notice-line bg-notice p-3">
            <h3 className="text-sm font-semibold">
              {t("workspace.previewHeading")}
            </h3>
            <div className="mt-2 grid max-h-48 gap-2 overflow-auto md:grid-cols-2">
              {prepared.preview.targets.map((target) => (
                <div key={target.targetId} className="min-w-0">
                  <p title={targetLabel(target)} className="truncate text-xs font-medium">
                    {targetLabel(target)}
                  </p>
                  <pre className={`mt-1 ${codeBlock}`}>
                    {target.command}
                  </pre>
                </div>
              ))}
            </div>
            <Button
              kind="primary"
              className="mt-3"
              busy={running === "send"}
              busyLabel={t("busy.sending")}
              disabled={busy}
              onClick={() => void run()}
            >
              {t("workspace.sendTargets", {
                count: prepared.preview.targets.length,
              })}
            </Button>
          </section>
        )}
        {dispatch === null ? null : (
          <section className="rounded-lg border border-line bg-card p-3">
            <h3 className="text-sm font-semibold">
              {t("workspace.deliveryResults")}
            </h3>
            <p className={`mt-1 ${hintText}`}>
              {t("workspace.deliveryNotice")}
            </p>
            <div className="mt-2 grid max-h-56 gap-2 overflow-auto md:grid-cols-2">
              {dispatch.results.map((result) => (
                <div
                  key={result.targetId}
                  className="min-w-0 rounded-md border border-line p-2"
                >
                  <p className="text-xs font-medium">
                    {targetLabel(result)} ·{" "}
                    {t(
                      result.status === "delivered"
                        ? "workspace.delivered"
                        : "workspace.deliveryFailed",
                    )}
                  </p>
                  {result.problem ? (
                    <p className="mt-1 text-xs text-danger">{terminalCommandProblemText(t, result.problem)}</p>
                  ) : null}
                </div>
              ))}
            </div>
          </section>
        )}
      </DialogScrollBody>
    </ModalShell>
  );
}
