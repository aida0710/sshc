import { apiClient, failureCode } from "./client";
import { postEmpty, postJSON, putJSON } from "./guards";
import { readOptions, type ReadScope } from "./readScope";
import { engineStreamPath, engineTerminalBase } from "./remoteEngines";
import type { components, operations } from "./schema";
import { unattendedRequest } from "./unattendedRequest";
import { validateOpenAPISchema } from "./validators.generated";

export type TerminalForward = components["schemas"]["TerminalForward"];
export type TerminalSession = components["schemas"]["TerminalSession"];
export type TerminalSessionList = components["schemas"]["TerminalSessionList"];
export type OpenTerminalSessionRequest = components["schemas"]["OpenTerminalSessionRequest"];
export type OpenTerminalSessionResponse = components["schemas"]["OpenTerminalSessionResponse"];
export type StartTerminalForwardRequest = components["schemas"]["StartTerminalForwardRequest"];
type StartTerminalForwardOptions = NonNullable<operations["startTerminalForward"]["parameters"]["query"]>;
export type TerminalStreamTicket = components["schemas"]["TerminalStreamTicket"];
export type TerminalDirectory = components["schemas"]["TerminalDirectory"];
export type TerminalConversation = components["schemas"]["TerminalConversation"];
export type LocalShellProfileList = components["schemas"]["LocalShellProfileList"];
export type TerminalHostKeyQuestion = components["schemas"]["TerminalHostKeyQuestion"];
export type TerminalHostKeyAnswer = components["schemas"]["TerminalHostKeyAnswer"];
export type TerminalPasswordSaveAnswer = components["schemas"]["TerminalPasswordSaveAnswer"];
// TerminalSessionPlace は、セッションを移す先である。workspaceId のワークスペースの、beforeId のセッションの前。
// beforeId が null なら、そのワークスペースの最後。
export type TerminalSessionPlace = { workspaceId: string; beforeId: string | null };

export type TerminalSessionsApi = {
  // streamPath is the WebSocket path a stream ticket from this API is redeemed at.
  streamPath: string;
  terminalSessions(): Promise<TerminalSessionList>;
  openTerminalSession(
    request: OpenTerminalSessionRequest,
  ): Promise<OpenTerminalSessionResponse>;
  terminalStreamTicket(id: string, cursor?: number): Promise<TerminalStreamTicket>;
  reconnectTerminalSession(id: string): Promise<TerminalSessionList>;
  stopTerminalReconnect(id: string): Promise<TerminalSessionList>;
  // answerTerminalHostKey answers the session's hostKeyQuestion, as typing yes or no in the terminal would.
  answerTerminalHostKey(id: string, answer: TerminalHostKeyAnswer): Promise<TerminalSessionList>;
  // answerTerminalPasswordSave answers the session's passwordSaveQuestion.
  answerTerminalPasswordSave(id: string, answer: TerminalPasswordSaveAnswer): Promise<TerminalSessionList>;
  // startTerminalForward は一時転送を開く。checkDestination なら、sshc エンジンは開く前に接続先から転送先へ1度
  // つないでみて、つなげなければ転送を開かずに断る（terminal_forward_unreachable）。
  startTerminalForward(
    id: string,
    request: StartTerminalForwardRequest,
    options?: StartTerminalForwardOptions,
  ): Promise<TerminalSessionList>;
  // retryTerminalForward は、開けなかった保存済みの転送（problem のある項目）を、今の接続で開き直す。
  retryTerminalForward(
    id: string,
    forwardId: string,
  ): Promise<TerminalSessionList>;
  stopTerminalForward(
    id: string,
    forwardId: string,
  ): Promise<TerminalSessionList>;
  setTerminalSessionTitle(
    id: string,
    title: string | null,
  ): Promise<TerminalSessionList>;
  // closeTerminalSessionWithUndo は、セッションを一覧から外し、取り消せる時間のあいだエンジンに持たせておく。
  // 答えの closed に載れば取り消せる。設定がオフならすぐ止め、closed に載らない。
  closeTerminalSessionWithUndo(id: string): Promise<TerminalSessionList>;
  // undoCloseTerminalSession は、閉じたセッションを一覧の元の位置に戻す。
  undoCloseTerminalSession(id: string): Promise<TerminalSessionList>;
  // moveTerminalSession は、セッションを place へ移し、新しい並びの一覧を返す。並びはエンジンが持つ。
  moveTerminalSession(id: string, place: TerminalSessionPlace): Promise<TerminalSessionList>;
  // terminalSessionDirectory is where the program in the foreground of a local
  // shell works, or null when the engine cannot tell (an SSH session, macOS,
  // Windows, or a session that is not connected).
  terminalSessionDirectory(id: string): Promise<string | null>;
  // terminalSessionConversation は、ローカルシェルの前面の Claude Code とユーザーの会話を返す。エンジンが
  // 読めないとき（Claude Code が動いていない、SSH のセッション、Windows、この操作より古いエンジン）は null。
  // 画面が出している revision を渡すと、変わっていない会話は項目なしで返る。
  // before（前に受け取った cursor）を渡すと、記録の終わりではなく、その位置より前の部分を返す。
  terminalSessionConversation(id: string, asked?: { revision?: string | undefined; before?: string | undefined }): Promise<TerminalConversation | null>;
  // terminalSessionConversationImage は、会話の項目に付いた画像1枚（会話の答えが渡した ID のもの）を返す。
  terminalSessionConversationImage(id: string, imageId: string): Promise<Blob>;
  // attachTerminalSessionConversationImage は、Claude Code に渡す画像（チャットから送るもの、ターミナルに貼り付けた
  // もの）を、セッションのシェルが動くマシンのファイルに書き、その場所を返す。セッションの前面に Claude Code が
  // いなければ null。
  attachTerminalSessionConversationImage(id: string, image: Blob): Promise<string | null>;
  // terminalKeptShells は、エンジンが起動し直しても残るローカルのシェルの、セッションの ID を返す。この操作を持たない
  // 古いエンジンでは失敗する。
  terminalKeptShells(): Promise<string[]>;
  // shellProfiles lists the shells this engine can open: a run target's own,
  // not this machine's.
  shellProfiles(): Promise<LocalShellProfileList>;
};

// その操作のパスを持たない、古いエンジンの答えのコード。
const missingOperationCodes = ["not_found", "request_failed"];
// 閉じたセッションを戻せない、予期した理由。画面がその場で理由を言うので、共通の失敗の知らせは出さない。
const undoCloseRefusalCodes = ["terminal_close_not_undoable", "terminal_session_limit"];
// The engine cannot say where a session's program works; the caller falls back
// to what the shell reported, so these are not failures to show.
const directoryUnknownCodes = ["terminal_directory_unavailable", "terminal_session_not_found"];
// 画像を読めないときは、その画像の場所に何も出さないだけにする。
const conversationImageUnknownCodes = ["terminal_conversation_image_not_found", "terminal_conversation_unavailable", "terminal_session_not_found", "not_found", "request_failed", "network_request_failed"];
// 前面に Claude Code がいないセッションには、画像を渡せない。ターミナルに画像を貼り付けただけで起きるので、
// 画面がその場で理由を言い、共通の失敗の知らせは出さない。
const noClaudeCodeCode = "terminal_conversation_unavailable";
// セッションに読める会話が無いと、エンジンが答えたときのコード。画面はターミナルだけを出す。この操作より古い
// エンジンには、この操作のパスが無い。エンジンに聞けなかったとき（回線や接続先への SSH が切れているあいだ）は、会話が
// 無くなったとは言えないので、ここには含めず、読み手に失敗として渡す。
const noConversationCodes = ["terminal_conversation_unavailable", "terminal_session_not_found", ...missingOperationCodes];

function validateTerminalSessionList(value: unknown): TerminalSessionList {
  return validateOpenAPISchema<TerminalSessionList>("TerminalSessionList", value);
}

function validateOpenTerminalSession(
  value: unknown,
): OpenTerminalSessionResponse {
  return validateOpenAPISchema<OpenTerminalSessionResponse>("OpenTerminalSessionResponse", value);
}

function validateShellProfiles(value: unknown): LocalShellProfileList {
  return validateOpenAPISchema<LocalShellProfileList>("LocalShellProfileList", value);
}

function validateStreamTicket(value: unknown): TerminalStreamTicket {
  return validateOpenAPISchema<TerminalStreamTicket>("TerminalStreamTicket", value);
}

// The terminal sessions of one engine: opening, streaming, reconnecting,
// forwarding, renaming and closing them. `base` is that engine's terminal API:
// this machine's /api/v1/terminal, or a run-target engine's
// /api/v1/engines/{alias}/terminal that this machine's engine forwards.
//
// reads, when given, ends the reads the screen makes on its own (the list and the shells). A change is never aborted:
// by then the engine may be carrying it out, and only its answer says how it went.
export function createTerminalSessionsApi(base: string, streamPath: string, reads?: ReadScope): TerminalSessionsApi {
  return {
    streamPath,
    async terminalSessions() {
      return validateTerminalSessionList(
        await apiClient.read(`${base}/sessions`, { ...readOptions(reads), ...unattendedRequest }),
      );
    },
    async openTerminalSession(request) {
      return validateOpenTerminalSession(
        await postJSON<unknown>(`${base}/sessions`, request),
      );
    },
    async terminalStreamTicket(id, cursor) {
      const suffix = cursor === undefined ? "" : `?cursor=${encodeURIComponent(String(cursor))}`;
      return validateStreamTicket(
        await postEmpty<unknown>(
          `${base}/sessions/${encodeURIComponent(id)}/stream${suffix}`,
          unattendedRequest,
        ),
      );
    },
    async reconnectTerminalSession(id) {
      return validateTerminalSessionList(
        await postEmpty<unknown>(
          `${base}/sessions/${encodeURIComponent(id)}/reconnect`,
        ),
      );
    },
    async stopTerminalReconnect(id) {
      return validateTerminalSessionList(
        await postEmpty<unknown>(
          `${base}/sessions/${encodeURIComponent(id)}/reconnect/stop`,
        ),
      );
    },
    async answerTerminalHostKey(id, answer) {
      return validateTerminalSessionList(
        await postJSON<unknown>(
          `${base}/sessions/${encodeURIComponent(id)}/host-key`,
          answer,
        ),
      );
    },
    async answerTerminalPasswordSave(id, answer) {
      return validateTerminalSessionList(
        await postJSON<unknown>(
          `${base}/sessions/${encodeURIComponent(id)}/password-save`,
          answer,
        ),
      );
    },
    async startTerminalForward(id, request, options = {}) {
      const check = options.checkDestination === true ? "?checkDestination=true" : "";
      return validateTerminalSessionList(
        await postJSON<unknown>(
          `${base}/sessions/${encodeURIComponent(id)}/forwards${check}`,
          request,
        ),
      );
    },
    async retryTerminalForward(id, forwardId) {
      return validateTerminalSessionList(
        await postEmpty<unknown>(
          `${base}/sessions/${encodeURIComponent(id)}/forwards/${encodeURIComponent(forwardId)}/retry`,
        ),
      );
    },
    async stopTerminalForward(id, forwardId) {
      return validateTerminalSessionList(
        await apiClient.mutate<unknown>(
          `${base}/sessions/${encodeURIComponent(id)}/forwards/${encodeURIComponent(forwardId)}`,
          {
            method: "DELETE",
          },
        ),
      );
    },
    async setTerminalSessionTitle(id, title) {
      return validateTerminalSessionList(
        await putJSON<unknown>(`${base}/sessions/${encodeURIComponent(id)}/title`, { title }),
      );
    },
    async terminalSessionDirectory(id) {
      try {
        const directory = validateOpenAPISchema<TerminalDirectory>("TerminalDirectory", await apiClient.read(
          `${base}/sessions/${encodeURIComponent(id)}/directory`,
          { locallyHandledCodes: directoryUnknownCodes },
        ));
        return directory.path;
      } catch (error) {
        if (directoryUnknownCodes.includes(failureCode(error))) return null;
        throw error;
      }
    },
    async terminalSessionConversation(id, asked = {}) {
      const parameters = new URLSearchParams();
      if (asked.revision !== undefined) parameters.set("revision", asked.revision);
      if (asked.before !== undefined) parameters.set("before", asked.before);
      const query = parameters.size === 0 ? "" : `?${parameters.toString()}`;
      try {
        return validateOpenAPISchema<TerminalConversation>("TerminalConversation", await apiClient.read(
          `${base}/sessions/${encodeURIComponent(id)}/conversation${query}`,
          { locallyHandledCodes: [...noConversationCodes, ...unattendedRequest.locallyHandledCodes] },
        ));
      } catch (error) {
        if (noConversationCodes.includes(failureCode(error))) return null;
        throw error;
      }
    },
    async attachTerminalSessionConversationImage(id, image) {
      try {
        const attached = validateOpenAPISchema<components["schemas"]["TerminalConversationAttachedImage"]>(
          "TerminalConversationAttachedImage",
          await apiClient.mutate<unknown>(`${base}/sessions/${encodeURIComponent(id)}/conversation/images`, {
            method: "POST",
            headers: { "Content-Type": "application/octet-stream" },
            body: image,
          }, { locallyHandledCodes: [noClaudeCodeCode] }),
        );
        return attached.path;
      } catch (error) {
        if (failureCode(error) === noClaudeCodeCode) return null;
        throw error;
      }
    },
    async terminalSessionConversationImage(id, imageId) {
      const response = await apiClient.send(`${base}/sessions/${encodeURIComponent(id)}/conversation/images/${encodeURIComponent(imageId)}`, { method: "GET" }, { locallyHandledCodes: conversationImageUnknownCodes });
      if (!response.ok) throw new Error("conversation_image_unreadable");
      return await response.blob();
    },
    async moveTerminalSession(id, { workspaceId, beforeId }) {
      return validateTerminalSessionList(
        await putJSON<unknown>(
          `${base}/sessions/${encodeURIComponent(id)}/workspace`,
          beforeId === null ? { workspaceId } : { workspaceId, beforeId },
        ),
      );
    },
    async closeTerminalSessionWithUndo(id) {
      return validateTerminalSessionList(await postEmpty<unknown>(`${base}/sessions/${encodeURIComponent(id)}/close`));
    },
    async undoCloseTerminalSession(id) {
      return validateTerminalSessionList(await apiClient.mutate<unknown>(
        `${base}/sessions/${encodeURIComponent(id)}/undo-close`,
        { method: "POST" },
        { locallyHandledCodes: undoCloseRefusalCodes },
      ));
    },
    async terminalKeptShells() {
      const kept = validateOpenAPISchema<components["schemas"]["TerminalKeptShells"]>("TerminalKeptShells", await apiClient.read(
        `${base}/kept-shells`,
        { ...readOptions(reads), locallyHandledCodes: [...missingOperationCodes, ...unattendedRequest.locallyHandledCodes] },
      ));
      return kept.sessionIds;
    },
    async shellProfiles() {
      return validateShellProfiles(await apiClient.read(`${base}/shell-profiles`, readOptions(reads)));
    },
  };
}

// This machine's own terminal sessions.
export const terminalSessionsApi = createTerminalSessionsApi("/api/v1/terminal", "/terminal/stream");

// runTargetTerminalSessionsApi is the terminal API of a run-target engine, as
// this machine's engine forwards it.
export function runTargetTerminalSessionsApi(alias: string, reads?: ReadScope): TerminalSessionsApi {
  return createTerminalSessionsApi(engineTerminalBase(alias), engineStreamPath(alias), reads);
}
