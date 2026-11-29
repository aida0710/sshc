// maxSessionTitleLength は、sshcエンジンが受け付けるセッションの名前の長さ（文字数）の上限である
// （internal/terminal の MaxTitle、api/openapi.yaml の SetTerminalSessionTitleRequest）。
export const maxSessionTitleLength = 64;

// withinSessionTitleLength は、名前を上限の文字数で切る。エンジンは UTF-16 の長さではなく文字（符号位置）を数えるので、
// input の maxLength ではなくここで切る。maxLength は絵文字1つを2と数え、受け付けられる名前まで断る。
export function withinSessionTitleLength(title: string): string {
  const characters = [...title];
  return characters.length <= maxSessionTitleLength ? title : characters.slice(0, maxSessionTitleLength).join("");
}
