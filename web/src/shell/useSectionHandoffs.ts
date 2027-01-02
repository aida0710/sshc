import { useCallback, useRef, useState } from "react";
import type { CreateConnectionDraft } from "../connections/createConnectionDraft";
import type { FileTarget } from "../explorer/ConfigExplorer";
import type { GeneratedPrivateKeyHandoff, GeneratedPublicKeyHandoff } from "../keys/workflow";
import { configFileLocation } from "../routing/configFileRoute";
import type { Section } from "../routing/sectionRoute";
import type { RemotePathAction, SFTPTarget } from "../sftp/SFTPPanel";

// A handoff the receiving section clears by the request number it took, so a
// newer handoff sent while the section was acting on the old one survives.
function useNumberedHandoff<Target>() {
  const [target, setTarget] = useState<(Target & { request: number }) | null>(null);
  const sequence = useRef(0);
  const send = useCallback((next: Target) => {
    sequence.current += 1;
    setTarget({ ...next, request: sequence.current });
  }, []);
  const consume = useCallback((request: number) => {
    setTarget((current) => current?.request === request ? null : current);
  }, []);
  return { target, send, consume };
}

// useEngineHandoff は、渡すものを sshc エンジンごとに1つ持ち、選んでいるエンジン（runTarget）の分を返す。受け取る
// 画面を開くまでにリモートセッションを切り替えられるので、1つだけ持つと、別のマシンの画面が受け取ってしまう。
// 切り替えで捨てずに残すのは、元のエンジンへ戻ったときに続けられるようにするためである。
function useEngineHandoff<Target>(runTarget: string | null) {
  const [targets, setTargets] = useState<ReadonlyMap<string | null, Target>>(new Map());
  const change = useCallback((next: Target | null) => {
    setTargets((current) => {
      if ((current.get(runTarget) ?? null) === next) return current;
      const changed = new Map(current);
      if (next === null) changed.delete(runTarget);
      else changed.set(runTarget, next);
      return changed;
    });
  }, [runTarget]);
  return [targets.get(runTarget) ?? null, change] as const;
}

// Things one section hands to another as the user is sent there: a config
// line to open, a remote path for the file browser, a key just generated for
// a connection form or a server, and a connection draft parked while its
// prerequisite is created. Each is consumed by the section that receives it,
// so coming back to that section later starts from its own default view.
export function useSectionHandoffs({ runTarget, navigate, navigateLocation }: {
  // runTarget は、画面が使う sshc エンジン。null はこのマシン。
  runTarget: string | null;
  navigate: (section: Section) => void;
  navigateLocation: (url: string) => void;
}) {
  const fileHandoff = useNumberedHandoff<Omit<FileTarget, "request">>();
  const sftpHandoff = useNumberedHandoff<Omit<SFTPTarget, "request">>();
  const [connectionDraft, setConnectionDraft] = useEngineHandoff<CreateConnectionDraft>(runTarget);
  const [connectionKey, setConnectionKey] = useEngineHandoff<GeneratedPrivateKeyHandoff>(runTarget);
  const [publicKey, setPublicKey] = useEngineHandoff<GeneratedPublicKeyHandoff>(runTarget);
  const consumeConnectionKey = useCallback(() => setConnectionKey(null), [setConnectionKey]);
  const consumePublicKey = useCallback(() => setPublicKey(null), [setPublicKey]);

  function openFile(path: string, line: number) {
    fileHandoff.send({ path, line });
    navigateLocation(configFileLocation({ kind: "file", path }));
  }

  function openRemotePath(alias: string, path: string, action: RemotePathAction) {
    sftpHandoff.send({ alias, path, action });
    navigate("Files");
  }

  function assignGeneratedKey(key: GeneratedPrivateKeyHandoff) {
    setConnectionKey(key);
    navigate("Connections");
  }

  function installGeneratedKey(key: GeneratedPublicKeyHandoff) {
    setPublicKey(key);
    navigate("Remote Keys");
  }

  return {
    fileTarget: fileHandoff.target,
    consumeFileTarget: fileHandoff.consume,
    sftpTarget: sftpHandoff.target,
    consumeSftpTarget: sftpHandoff.consume,
    connectionDraft,
    setConnectionDraft,
    connectionKey,
    publicKey,
    consumeConnectionKey,
    consumePublicKey,
    openFile,
    openRemotePath,
    assignGeneratedKey,
    installGeneratedKey,
  };
}
