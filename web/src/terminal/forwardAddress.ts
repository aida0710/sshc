import type { TerminalForward } from "../api/terminalSessions";
import type { Translate } from "../i18n/context";

// forwardAddress は、ポート転送の待ち受けと宛先を1行にする。
export function forwardAddress(forward: TerminalForward, t: Translate): string {
  if (forward.kind === "remote") return t("terminal.forwardRemoteAddress", { listen: forward.listen, to: forward.to });
  if (forward.kind === "dynamic") return `socks5://${forward.listen}`;
  if (forward.kind === "agent") return forward.listen;
  return `${forward.listen} → ${forward.to}`;
}
