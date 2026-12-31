import { directUserPattern, maxDirectDestinationLength, maxUserLength } from "../rules/generated";
import { readPort, splitHostAndPort } from "../rules/hostAndPort";
import { isValidHostName } from "../rules/rules";

// DirectDestination is a place to connect to without saving it: what `ssh` takes on its command line. text is
// what the engine is asked to open (internal/validate/direct_destination.go reads the same form).
export type DirectDestination = {
  text: string;
  user: string;
  host: string;
  // port is left out when it is not written: the config files or the default 22 decide.
  port?: number;
};

// parseDirectDestination reads user@host[:port], or answers null for anything else: most of what is typed in a
// search is a search.
export function parseDirectDestination(raw: string): DirectDestination | null {
  const text = raw.trim();
  const at = text.lastIndexOf("@");
  if (at < 0 || text.length > maxDirectDestinationLength) return null;
  const user = text.slice(0, at);
  if (user.length > maxUserLength || !directUserPattern.test(user)) return null;
  const split = splitHostAndPort(text.slice(at + 1));
  if (split === null || !isValidHostName(split.host)) return null;
  if (split.port === undefined) return { text, user, host: split.host };
  const port = readPort(split.port);
  if (port === null) return null;
  return { text, user, host: split.host, port };
}

// sshSessionTarget says where an SSH session opens, in the terms the engine asks for it.
export function sshSessionTarget(name: string): { alias: string } | { destination: string } {
  return isDirectDestination(name) ? { destination: name } : { alias: name };
}

// isDirectDestination tells a session opened on a direct destination from one opened on a saved connection: a
// connection name cannot hold an @ (aliasPattern). Such a session has no connection name to read files or settings by.
export function isDirectDestination(alias: string): boolean {
  return alias.includes("@");
}
