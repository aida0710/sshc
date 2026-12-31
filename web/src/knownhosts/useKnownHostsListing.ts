import { useCallback, useEffect, useRef, useState } from "react";
import type { KnownHostEntry, KnownHostsApi, KnownHostsResponse } from "../api/knownHosts";
import { useRequestGeneration } from "../ui/useRequestGeneration";

export type KnownHostsListing = {
  // file は、known_hosts のすべての行である。まだ読めていなければ null。検索で絞り込んだ行からは分からない件数と、
  // まだ何も信頼していないことは、ここから決める。
  file: KnownHostsResponse | null;
  // entries は、検索の語に一致する行である。語が空ならすべての行になる。
  entries: KnownHostEntry[];
  query: string;
  // failure は、最後の読み込みが失敗した理由である。読めれば null に戻る。
  failure: unknown;
  search(query: string): Promise<void>;
  // reload は、known_hosts を書き換えたあとに読み直す。検索の語は変えない。
  reload(): Promise<void>;
};

// useKnownHostsListing は、known_hosts の行と、検索で絞り込んだ行を持つ。
export function useKnownHostsListing(api: KnownHostsApi): KnownHostsListing {
  const [query, setQuery] = useState("");
  const [file, setFile] = useState<KnownHostsResponse | null>(null);
  const [matches, setMatches] = useState<KnownHostEntry[] | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  // 検索は1文字ごとに走る。ファイル全体まで毎回は読まず、まだ読めていないときと、書き換えたあとだけ読む。
  const fileOutdated = useRef(true);
  // 答えは頼んだ順に届くとは限らない。最後に頼んだ答えだけを一覧にする。
  const requests = useRequestGeneration();
  // 書き換えの答えを待つあいだに検索の語が変わっても、読み直しは今の語で行う。
  const latestQuery = useRef("");

  const read = useCallback(async (wanted: string) => {
    const isCurrent = requests.begin();
    try {
      const [wholeFile, matching] = await Promise.all([
        fileOutdated.current || wanted === "" ? api.knownHosts("") : null,
        wanted === "" ? null : api.knownHosts(wanted),
      ]);
      if (!isCurrent()) return;
      if (wholeFile !== null) {
        fileOutdated.current = false;
        setFile(wholeFile);
      }
      setMatches(matching === null ? null : matching.entries);
      setFailure(null);
    } catch (caught) {
      if (isCurrent()) setFailure(caught);
    }
  }, [api, requests]);

  useEffect(() => {
    void read("");
    return requests.retire;
  }, [read, requests]);

  return {
    file,
    entries: matches ?? file?.entries ?? [],
    query,
    failure,
    search(next) {
      latestQuery.current = next;
      setQuery(next);
      return read(next);
    },
    reload() {
      fileOutdated.current = true;
      return read(latestQuery.current);
    },
  };
}
