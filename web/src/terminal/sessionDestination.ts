import { createContext, useContext } from "react";
import type { TerminalSession } from "../api/terminalSessions";
import { runTargetName } from "../api/runTargetNames";
import { useTranslate } from "../i18n/context";
import { savedConnectionOf, terminalDisplayTitle, terminalSubtitle } from "./terminalPresentation";

// SessionAddressesContext holds the address (user@host:port) of each saved connection of the engine the sessions
// run on, by alias.
export const SessionAddressesContext = createContext<ReadonlyMap<string, string>>(new Map());

// SessionEngineContext は、この下のセッションが動いているリモートセッション（run target）である。null はこのマシン。
// シェルには、動いているマシンの名前を出す。
export const SessionEngineContext = createContext<string | null>(null);

// SessionDestination は、行き先の字と字体。接続名は名前の字体、アドレスと localhost は等幅の字体で出す。
export type SessionDestination = { text: string; font: "font-name" | "font-mono" };

// useSessionDestination is the line under a session's name: where it connects. A session named after its
// alias would say the same thing twice, so that one says the address instead.
export function useSessionDestination(session: TerminalSession): SessionDestination {
  const t = useTranslate();
  const addresses = useContext(SessionAddressesContext);
  const engine = useContext(SessionEngineContext);
  const destination = terminalSubtitle(session, t, engine);
  const connectionName = session.kind === "ssh" ? savedConnectionOf(session) : engine === null ? null : runTargetName(engine);
  const address = session.kind === "ssh" && terminalDisplayTitle(session) === destination ? addresses.get(destination) : undefined;
  if (address !== undefined) return { text: address, font: "font-mono" };
  return { text: destination, font: destination === connectionName ? "font-name" : "font-mono" };
}
