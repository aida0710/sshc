import { useEngineApis } from "../shell/engineApis";
import { useEffect, useRef, useState } from "react";
import { type RemoteEntry, type RemoteSearchResult } from "./api";
import type { ReadingOptions, SFTPBrowserModel } from "./useSFTPBrowser";
import type { SearchMode } from "./contentToolTypes";

type SearchResult = RemoteSearchResult & { root: string; mode: SearchMode };
type SearchQuery = Pick<SearchResult, "query" | "root" | "mode">;

// The filter box and the recursive search behind it. While a search is
// showing, the rows are its results rather than one directory; everything
// that reads rows must read `listedEntries`, not the browser's entries.
export function useSFTPSearch({
  browser,
  onResults,
}: {
  browser: SFTPBrowserModel;
  // onResults は、行を検索結果に替えたあとに呼ぶ。refresh は、見せていた検索結果を同じ検索で読み直したか。
  onResults?: (results: RemoteEntry[], info: { refresh: boolean }) => void;
}) {
  const { sftp: { files: sftpApi } } = useEngineApis();
  const { alias, path, entries } = browser;
  const [search, setSearch] = useState<SearchResult | null>(null);
  const latestSearch = useRef(search);
  latestSearch.current = search;
  const [filter, setFilter] = useState("");
  const [remoteMode, setMode] = useState<SearchMode>("name");
  // Sources without recursive search retain their existing name filter.
  const mode: SearchMode = browser.source?.can.search === true ? remoteMode : "name";
  const [searching, setSearching] = useState(false);
  const request = useRef<SearchQuery & { controller: AbortController; refresh: boolean } | null>(null);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);

  useEffect(() => () => { request.current?.controller.abort(); }, [alias, path]);

  useEffect(() => {
    if (mobileSearchOpen) searchInput.current?.focus();
  }, [mobileSearchOpen]);

  const listedEntries = search === null ? entries : search.entries;
  const normalizedFilter = filter.trim().toLocaleLowerCase();
  // isFiltering は、欄の文字が、名前の合わない行を隠しているか。
  // The filter box is the query in search mode; matching again locally would
  // hide results whose match is in a parent directory's name.
  const isFiltering = normalizedFilter !== "" && search === null && mode !== "content";
  const matches = (rows: RemoteEntry[]) => isFiltering
    ? rows.filter((entry) => entry.name.toLocaleLowerCase().includes(normalizedFilter))
    : rows;

  function abortRequest() {
    request.current?.controller.abort();
  }

  async function runSearch(searchQuery: SearchQuery = { query: filter, root: search?.root ?? path, mode }, { refresh = false, ...reading }: ReadingOptions & { refresh?: boolean } = {}) {
    const { query, root } = searchQuery;
    const needle = searchQuery.mode === "name" ? query.trim() : query;
    if (!browser.source?.can.search || alias === "" || needle.trim() === "" || root === "") return;
    abortRequest();
    const controller = new AbortController();
    const started = { ...searchQuery, controller, refresh };
    request.current = started;
    setSearching(true);
    const found = await browser.track(root, async () => {
      try {
        return await sftpApi.search({ alias, path: root, query: needle, mode: searchQuery.mode, signal: controller.signal });
      } catch (error) {
        if (controller.signal.aborted) return null;
        throw error;
      }
    }, reading);
    if (request.current !== started) return;
    setSearching(false);
    request.current = null;
    if (found === null || controller.signal.aborted) return;
    setSearch({ ...found, root: found.path, mode: searchQuery.mode });
    onResults?.(found.entries, { refresh });
  }

  // leaveResults は、見せている検索結果を消す。欄に検索の語を残すと、絞り込みとして働き、次に見せるフォルダの行を隠す。
  // 検索していないときに入力した絞り込みは、フォルダを移っても残す。
  function leaveResults() {
    if (latestSearch.current === null) return;
    setSearch(null);
    setFilter("");
  }

  function endSearch() {
    abortRequest();
    if (search === null) return;
    leaveResults();
    void browser.load(search.root);
  }

  // refreshCurrent は、ペインが今見せているものを読み直す。検索結果の項目の名前を変えたり削除したりしたときに、見ていない
  // フォルダを読み直しても、結果の行は変わらない。
  // 変更を待ったあとの、古い描画のコールバックからも呼ばれる。そのあいだに始めた検索や終えた検索に合わせるため、描画の時点の
  // search ではなく今の検索を見る。
  function refreshCurrent(reading: ReadingOptions = {}): Promise<unknown> {
    const running = request.current?.controller.signal.aborted === false ? request.current : null;
    const current = running ?? latestSearch.current;
    if (current === null) return browser.refresh(reading);
    return runSearch({ query: current.query, root: current.root, mode: current.mode }, { ...reading, refresh: running?.refresh ?? true });
  }

  // Whether a completed deletion at `target` touches what is on screen.
  function covers(target: string, parentOf: (candidate: string) => string): boolean {
    if (search === null) return parentOf(target) === path;
    return search.root === "/" || target === search.root || target.startsWith(`${search.root}/`);
  }

  function clear() {
    abortRequest();
    setSearch(null);
    setFilter("");
    setMobileSearchOpen(false);
  }

  return {
    mode,
    setMode: (next: SearchMode) => { abortRequest(); setMode(next); setSearch(null); },
    searching,
    cancelSearch: abortRequest,
    search,
    leaveResults,
    filter,
    setFilter,
    normalizedFilter,
    isFiltering,
    listedEntries,
    matches,
    mobileSearchOpen,
    setMobileSearchOpen,
    searchInput,
    runSearch,
    endSearch,
    refreshCurrent,
    covers,
    clear,
  };
}

export type SFTPSearchModel = ReturnType<typeof useSFTPSearch>;
