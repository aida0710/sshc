import { useCallback, useState } from "react";
import { ApiError } from "../api/client";
import { runTargetName } from "../api/runTargetNames";
import type { RemoteEngineAction, RemoteEngineActionLog, RemoteEnginesApi } from "../api/remoteEngines";
import type { Translate } from "../i18n/context";
import { useCommandOutput } from "../ui/useCommandOutput";
import { usePolling } from "../ui/usePolling";
import { runTargetFailure, runTargetFailureOfCode, type RunTargetFailure } from "./runTargetProblem";

// engineActionPollMs is how often a running action's output is read. The
// host's sshc writes a line every few seconds while it downloads and installs,
// so once a second shows each line as it comes without asking more often.
const engineActionPollMs = 1000;

// maxEngineActionOutput is how much of an action's output stays on screen, the
// same 64 KiB the engine keeps for each action.
const maxEngineActionOutput = 64 * 1024;

export type EngineActionResult = { action: RemoteEngineAction; succeeded: boolean };

export type EngineActionState = {
  running: RemoteEngineAction | null;
  // output is what the host's sshc has written for the running or last action,
  // growing while it runs.
  output: string;
  // lastResult says how the host's sshc exited; null while an action runs or
  // when it ended for another reason, which actionProblem says.
  lastResult: EngineActionResult | null;
  actionProblem: RunTargetFailure | null;
  run: (action: RemoteEngineAction) => Promise<void>;
};

// FollowedAction is the action this screen started and follows in the log.
type FollowedAction = { action: RemoteEngineAction; generation: number };

// useEngineAction starts stopping, restarting or updating a run-target engine
// and follows the host's sshc output until it ends. The action runs on this
// machine's engine, so leaving the screen stops only the following.
export function useEngineAction({
  runTarget,
  api,
  translate,
  onEnded,
}: {
  runTarget: string;
  api: RemoteEnginesApi;
  translate: Translate;
  // onEnded runs once an action has ended, however it ended.
  onEnded: () => void;
}): EngineActionState {
  const [running, setRunning] = useState<RemoteEngineAction | null>(null);
  const [followed, setFollowed] = useState<FollowedAction | null>(null);
  const { output, nextCursor, receive, restart } = useCommandOutput(maxEngineActionOutput);
  const [lastResult, setLastResult] = useState<EngineActionResult | null>(null);
  const [actionProblem, setActionProblem] = useState<RunTargetFailure | null>(null);

  const end = useCallback((result: EngineActionResult | null, problem: RunTargetFailure | null) => {
    setFollowed(null);
    setRunning(null);
    setLastResult(result);
    setActionProblem(problem);
    onEnded();
  }, [onEnded]);

  const run = useCallback(async (action: RemoteEngineAction) => {
    setRunning(action);
    setActionProblem(null);
    setLastResult(null);
    restart();
    try {
      const started = await api.control(runTarget, action);
      setFollowed({ action, generation: started.generation });
    } catch (error) {
      setRunning(null);
      setActionProblem(runTargetFailure(translate, error, runTargetName(runTarget)));
    }
  }, [runTarget, api, restart, translate]);

  usePolling(async (isCurrent) => {
    if (followed === null) return;
    let log: RemoteEngineActionLog;
    try {
      log = await api.actionLog(runTarget, nextCursor());
    } catch (error) {
      // A request that never got an answer is retried on the next tick; an
      // answer refusing it means the progress is gone.
      if (!isCurrent() || !(error instanceof ApiError)) return;
      end(null, runTargetFailure(translate, error, runTargetName(runTarget)));
      return;
    }
    if (!isCurrent()) return;
    if (log.generation !== followed.generation) {
      // Another screen started a later action, so this one's output is gone.
      end(null, runTargetFailureOfCode(translate, "remote_engine_no_action", runTargetName(runTarget)));
      return;
    }
    receive(log);
    // The end is read only once every byte before it has been shown.
    if (!log.done || log.cursor.next < log.cursor.end) return;
    if (log.problem !== undefined) {
      end(null, runTargetFailureOfCode(translate, log.problem, runTargetName(runTarget)));
      return;
    }
    end({ action: followed.action, succeeded: log.succeeded }, null);
  }, { intervalMs: engineActionPollMs, enabled: followed !== null, immediately: true });

  return { running, output, lastResult, actionProblem, run };
}
