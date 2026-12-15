const controlCharacters = /[\u0000-\u001f]/g;
const separators = /[\s~`!@#$%^&*()\-_+=[\]{}|\;:"'“”‘’<>,.?/]+/g;
const latinAccents = /[̀-ͯ]/g;

// 見出しの文から、URLの`#`のあとに書くidを作る。規則はVitePressの既定の関数と同じで、最後のNFCだけが違う。
// 既定の関数は「じ」を「し」と濁点の2文字に分けたまま返す。本文のリンクは1文字の「じ」で書くので、
// そのidとは一致せず、押しても見出しへ移動しない。
export function headingSlug(title: string): string {
  return title
    .normalize("NFKD")
    .replace(latinAccents, "")
    .replace(controlCharacters, "")
    .replace(separators, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/^(\d)/, "_$1")
    .toLowerCase()
    .normalize("NFC");
}
