import { useState } from "react";
import type { HostKeyChange } from "../api/knownHosts";
import { useTranslate } from "../i18n/context";
import { useEngineApis } from "./engineApis";

// savedKeysDeletable は、比べた古い鍵を sshc がすべて削除できるかである。1つでも残ると、再接続してもまた同じ理由で
// 断られるので、一部だけの削除は勧めない。
export function savedKeysDeletable(change: HostKeyChange): boolean {
  return change.savedKeys.every((saved) => saved.deletable);
}

// HostKeyChangeReview は、変わったホスト鍵を確かめる枠（HostKeyChangeCard）の開閉と、古い鍵の削除である。
export type HostKeyChangeReview = {
  // open は枠を開く。確かめる変更が無ければ undefined。
  open: (() => void) | undefined;
  // reviewed は、枠を開いて確かめている変更である。閉じているあいだは null。
  reviewed: HostKeyChange | null;
  close: () => void;
  // removeSavedKeys は、枠に出した古い鍵の行だけを known_hosts から削除し、続けて再接続する。
  removeSavedKeys: () => void;
  removing: boolean;
  // problem は、削除できなかった理由である。無ければ空。
  problem: string;
  // removedKeyOf は、この枠で古い鍵を削除したホストかである。続く接続は、新しい鍵を受け入れるかを尋ねる。
  removedKeyOf: (host: Host) => boolean;
};

type Host = Pick<HostKeyChange, "alias" | "hostName">;

export function useHostKeyChangeReview({ change, opensByItself, onClose, onRemoved }: {
  change: HostKeyChange | undefined;
  // opensByItself は、接続を断ったときに、ユーザーが開かなくても枠を出すかである。
  opensByItself: boolean;
  // onClose は、ユーザーが何も削除せずに枠を閉じたことを受け取る。
  onClose?: () => void;
  onRemoved: () => void;
}): HostKeyChangeReview {
  const t = useTranslate();
  const { knownHosts } = useEngineApis();
  // shown は、ユーザーが枠を開いたか閉じたかである。どちらもしていなければ null。
  const [shown, setShown] = useState<boolean | null>(null);
  const [removing, setRemoving] = useState(false);
  const [problem, setProblem] = useState("");
  const [removedHost, setRemovedHost] = useState<Host | null>(null);

  // 接続し直すと変更は消える。同じ理由でまた断られたら、前の開閉と失敗を引き継がずに、初めから尋ねる。
  if (change === undefined && !removing) {
    if (shown !== null) setShown(null);
    if (problem !== "") setProblem("");
  }

  async function removeSavedKeys({ savedKeys, alias, hostName }: HostKeyChange) {
    const [first] = savedKeys;
    if (removing || first === undefined) return;
    setRemoving(true);
    setProblem("");
    try {
      await knownHosts.deleteKnownHosts(savedKeys.map(({ line, digest }) => ({ line, digest })), first.path);
      setShown(false);
      setRemovedHost({ alias, hostName });
      onRemoved();
    } catch {
      setProblem(t("hostKeyChange.removeFailed"));
    } finally {
      setRemoving(false);
    }
  }

  return {
    open: change === undefined ? undefined : () => setShown(true),
    reviewed: change !== undefined && (shown ?? opensByItself) ? change : null,
    close: () => {
      setShown(false);
      setProblem("");
      onClose?.();
    },
    removeSavedKeys: () => { if (change !== undefined) void removeSavedKeys(change); },
    removing,
    problem,
    removedKeyOf: ({ alias, hostName }) => removedHost?.alias === alias && removedHost.hostName === hostName,
  };
}
