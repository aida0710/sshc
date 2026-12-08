// The names the operating systems go by, for the Go names the engine gives (runtime.GOOS).
const operatingSystemNames: Record<string, string> = {
  linux: "Linux", darwin: "macOS", windows: "Windows", freebsd: "FreeBSD", openbsd: "OpenBSD", android: "Android",
};

export function operatingSystemName(goos: string): string {
  return operatingSystemNames[goos] ?? goos;
}
