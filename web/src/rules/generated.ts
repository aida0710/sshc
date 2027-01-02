// 生成物である。手で編集しない。
//
// 出どころは internal/validate で、配っているのは cmd/rulegen である。
// 変えるならあちらを変えて make generate を走らせること。
//
// パターンは Go の RE2 と JavaScript が同じ意味で読む書き方に限ってある。
// 文字クラス・アンカー・回数指定だけで、後方参照も先読みも無い。

export const groupSegmentPattern = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
export const keyFileNamePattern = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
export const aliasPattern = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
export const hostnamePattern = /^[A-Za-z0-9]([A-Za-z0-9._-]*[A-Za-z0-9])?$/;
export const directUserPattern = /^[^\x00-\x20\x7f'"`$\\;&<>|(){}-][^\x00-\x20\x7f'"`$\\;&<>|(){}]*$/;

export const maxGroupSegments = 6;
export const maxGroupSegmentBytes = 64;
export const maxKeyFileNameBytes = 64;
export const publicKeyExtension = ".pub";
export const maxAliasLength = 64;
export const maxHostnameLength = 255;
export const maxUserLength = 255;
export const maxDirectDestinationLength = 519;
export const maxWorkspaceNameCharacters = 64;
export const maxSnippetNameBytes = 96;
export const maxSnippetDescriptionBytes = 2048;
export const maxSnippetCommandBytes = 65536;
export const maxSnippetVariables = 32;
export const maxSnippetVariableValueBytes = 16384;
export const maxSnippetSteps = 32;
export const maxSnippetStepWaitBytes = 256;
export const maxSnippetStepSendBytes = 4095;

// ~/.ssh の中で既に意味を持つ名前。グループ名にも鍵のファイル名にも効く。
// どちらも ~/.ssh の直下にその綴りを作る操作だからである。
//
// 大小文字を区別しない。既定の macOS ボリュームは "Config" と
// "config" を同じディレクトリエントリとして扱う。
export const reservedNames: ReadonlySet<string> = new Set([
  "authorized_keys",
  "authorized_keys2",
  "config",
  "connections",
  "environment",
  "keys",
  "known_hosts",
  "known_hosts2",
  "rc",
  "sshc",
]);

// 新しく付ける接続名に使えない名前。SFTP の API が、接続名を入れる段に同じ名前の固定のルートを置いている。
// ルーターは大文字と小文字を区別するので、同じ表記だけが重なる。
export const reservedAliases: ReadonlySet<string> = new Set([
  "local",
  "media",
  "media-tickets",
]);

// 値が行の残りそのものであるキーワード（小文字）。値を引数に分けず、引用し直さずに書く。
// 値を読むのはシェルで、引用し直すとシェルが読む文字列が変わる。
export const restOfLineKeywords: ReadonlySet<string> = new Set([
  "knownhostscommand",
  "localcommand",
  "proxycommand",
  "remotecommand",
]);
