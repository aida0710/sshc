const highestPort = 65535;

// splitHostAndPort reads host[:port]. A bare IPv6 address (two or more colons) cannot carry a port, as for `ssh`.
export function splitHostAndPort(text: string): { host: string; port?: string } | null {
  if (text.startsWith("[")) {
    const closing = text.indexOf("]");
    if (closing < 0) return null;
    const remainder = text.slice(closing + 1);
    if (remainder !== "" && !remainder.startsWith(":")) return null;
    return { host: text.slice(1, closing), ...(remainder === "" ? {} : { port: remainder.slice(1) }) };
  }
  const firstColon = text.indexOf(":");
  if (firstColon < 0 || text.indexOf(":", firstColon + 1) >= 0) return { host: text };
  return { host: text.slice(0, firstColon), port: text.slice(firstColon + 1) };
}

// readPort は、ポート番号として読める10進の数を返す。読めなければ null を返す。
export function readPort(text: string): number | null {
  if (!/^\d{1,5}$/.test(text)) return null;
  const port = Number(text);
  return port >= 1 && port <= highestPort ? port : null;
}
