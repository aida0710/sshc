import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import type { SiteConfig } from "vitepress";

// 相対リンクを絶対URLに直すためだけに使う。外部サイトへのリンクと区別できれば、どの名前でもよい。
const placeholderOrigin = "https://pages.invalid";

type BuiltPage = { url: URL; headingIds: Set<string>; links: URL[] };

// cleanUrlsのサイトなので、公開されるURLに.htmlとindexは付かない。
function publishedPath(htmlFile: string): string {
  return htmlFile.split(sep).join("/").replace(/\.html$/, "").replace(/(^|\/)index$/, "$1");
}

function readBuiltPage(outDir: string, base: string, htmlFile: string): BuiltPage {
  const html = readFileSync(join(outDir, htmlFile), "utf8");
  const url = new URL(base + publishedPath(htmlFile), placeholderOrigin);
  const hrefs = [...html.matchAll(/<a\s[^>]*?\bhref="([^"]*)"/g)].map((match) => match[1].replaceAll("&amp;", "&"));
  return {
    url,
    headingIds: new Set([...html.matchAll(/\sid="([^"]*)"/g)].map((match) => match[1])),
    links: hrefs.map((href) => new URL(href, url)),
  };
}

// VitePressのリンク切れの検査は、リンク先のページがあるかだけを確かめる。見出しの名前を変えたときに
// 前の名前へのリンクが残らないよう、書き出したHTMLで見出しまで確かめ、無ければビルドを失敗させる。
export function failOnMissingHeadings({ outDir, site }: SiteConfig): void {
  const htmlFiles = readdirSync(outDir, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".html"));
  const pages = htmlFiles.map((file) => readBuiltPage(outDir, site.base, file));
  const headingIdsByPath = new Map(pages.map((page) => [page.url.pathname, page.headingIds]));

  const missing = pages.flatMap((page) => page.links.flatMap((link) => {
    const headingId = decodeURIComponent(link.hash.slice(1));
    if (headingId === "" || link.origin !== placeholderOrigin) return [];
    if (headingIdsByPath.get(link.pathname)?.has(headingId)) return [];
    return [`${page.url.pathname} → ${link.pathname}#${headingId}`];
  }));
  if (missing.length > 0) {
    throw new Error(`リンク先の見出しがありません（${missing.length}件）\n${missing.join("\n")}`);
  }
}
