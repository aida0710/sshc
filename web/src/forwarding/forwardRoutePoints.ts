import type { Translate } from "../i18n/context";
import type { PortForwardKind } from "./portForwarding";

export type ForwardDraft = {
  kind: PortForwardKind;
  // sshServer は、SSH接続先の名前（接続名か、直接入力した宛先）である。
  sshServer: string;
  listenPort: string;
  destination: string;
};

export type ForwardRoutePoint = {
  machine: string;
  address: string;
  // entered は、address に入力した値が入っているかである。入力前は、どの欄の値が入るかを欄の名前で示す。
  entered: boolean;
};

export type ForwardRoutePoints = {
  listening: ForwardRoutePoint;
  // connecting は、SSHの反対側で転送先へ接続するマシンと、その宛先である。
  connecting: ForwardRoutePoint;
};

// sshc はどの種類の転送でも、待ち受けをループバックに限る（conn.forwardLoopbackOnly）。
const listenHost = "127.0.0.1";

// forwardRoutePoints は、入力中のポート転送が、どのマシンで待ち受け、どのマシンからどこへ接続するかを返す。
// リモート転送だけは、SSH接続先が待ち受け、sshcエンジンのマシンが転送先へ接続する。
export function forwardRoutePoints(t: Translate, { kind, sshServer, listenPort, destination }: ForwardDraft): ForwardRoutePoints {
  const engineMachine = t("forwardRoute.engineMachine");
  const [listeningMachine, connectingMachine] = kind === "remote" ? [sshServer, engineMachine] : [engineMachine, sshServer];
  return {
    listening: {
      machine: listeningMachine,
      address: `${listenHost}:${listenPort || t("advanced.portPlaceholder")}`,
      entered: listenPort !== "",
    },
    connecting: kind === "dynamic"
      ? { machine: connectingMachine, address: t("forwardRoute.chosenByApp"), entered: true }
      : { machine: connectingMachine, address: destination || t("conn.forwardDestination"), entered: destination !== "" },
  };
}
