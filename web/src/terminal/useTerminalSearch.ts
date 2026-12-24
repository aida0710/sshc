import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { SearchAddon } from "@xterm/addon-search";
import type { Terminal } from "@xterm/xterm";
import { matchesShortcut, shortcutsBlocked } from "../keyconfig/bindings";
import { currentBindings } from "../keyconfig/presets";
import { validSearchPattern, type TerminalSearchSettings } from "./search";
import { resizeKeepingMatch, type SelectedMatch } from "./resizeKeepingMatch";
import { placeShowingMatch, type BarEdge, type SearchScreen } from "./searchBarPlace";
import { searchBarInset, searchScreenOf, topLineShowing } from "./searchScreen";

export type TerminalSearchResult = { index: number; total: number };

const noResult: TerminalSearchResult = { index: -1, total: 0 };

// The last search of the page, which the next search starts from, in any
// session. It stays in memory: a query can hold a secret seen on the screen.
const lastSearch = { query: "", caseSensitive: false, regex: false };

// edgesToTry は、検索の帯を置いてみる端の順である。今の端 current で済むなら動かさない。
function edgesToTry(current: BarEdge, bottomIsFree: boolean): [BarEdge, ...BarEdge[]] {
  if (!bottomIsFree) return ["top"];
  return current === "top" ? ["top", "bottom"] : ["bottom", "top"];
}

// Search state for one terminal view. The xterm instance is recreated with
// the session, so the addon is bound from inside the terminal effect; the
// query and settings live in refs as well so the bound callbacks read the
// latest values without that effect re-running.
export function useTerminalSearch({ shortcutActive, covered = false, onOpenRefused, region, bottomInset, returnFocus }: {
  // When set, the shortcut is owned regardless of focus; otherwise only
  // while focus is inside the region.
  shortcutActive: boolean | undefined;
  // covered は、チャットがターミナルを覆っているかである。検索の欄も見つけた行も覆いの後ろになるので、開かず、開いて
  // いれば閉じる。
  covered?: boolean;
  // onOpenRefused は、覆われているあいだに、コマンドの検索から開こうとしたことを受け取る。
  onOpenRefused?: () => void;
  region: RefObject<HTMLElement | null>;
  // bottomInset は、検索の帯を下の端に置くときの、端からの間（px）である。知らせのカードが下の端にあって置けなければ null。
  bottomInset: RefObject<number | null>;
  // Called when the bar closes while it holds focus, which would otherwise
  // fall to the page and take the next keystrokes nowhere.
  returnFocus: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(lastSearch.query);
  const [caseSensitive, setCaseSensitive] = useState(lastSearch.caseSensitive);
  const [regex, setRegex] = useState(lastSearch.regex);
  const [invalid, setInvalid] = useState(false);
  const [result, setResult] = useState(noResult);
  const [barEdge, setBarEdge] = useState<BarEdge>("top");
  const barEdgeRef = useRef(barEdge);
  barEdgeRef.current = barEdge;
  const queryRef = useRef("");
  queryRef.current = query;
  const settingsRef = useRef<TerminalSearchSettings>({ caseSensitive: false, regex: false });
  settingsRef.current = { caseSensitive, regex };
  // True while the addon selects the match it moves to: that selection is the
  // search showing a result, not the person choosing text to copy.
  const selectingMatch = useRef(false);
  const returnFocusRef = useRef(returnFocus);
  returnFocusRef.current = returnFocus;
  const stepRef = useRef<(direction: 1 | -1) => void>(() => {});
  const refreshRef = useRef<() => void>(() => {});
  const clearRef = useRef<() => void>(() => {});
  const resizeRef = useRef<(resize: () => void) => void>((resize) => resize());
  const openRef = useRef(open);
  openRef.current = open;

  const coveredRef = useRef(covered);
  coveredRef.current = covered;
  const onOpenRefusedRef = useRef(onOpenRefused);
  onOpenRefusedRef.current = onOpenRefused;
  useEffect(() => {
    if (covered) setOpen(false);
  }, [covered]);

  const show = useCallback(() => {
    if (coveredRef.current) {
      onOpenRefusedRef.current?.();
      return;
    }
    setOpen(true);
    input.current?.focus();
    input.current?.select();
  }, []);

  useEffect(() => {
    // 覆われているあいだはキーを取らない。ブラウザの検索が、チャットの字を探せる。
    if (covered) return;
    const openSearch = (event: KeyboardEvent) => {
      if (!(shortcutActive ?? region.current?.contains(document.activeElement))) return;
      if (!matchesShortcut(event, "terminalSearch", currentBindings()) || shortcutsBlocked(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) show();
    };
    window.addEventListener("keydown", openSearch, true);
    return () => window.removeEventListener("keydown", openSearch, true);
  }, [shortcutActive, covered, region, show]);

  useEffect(() => {
    if (open) refreshRef.current();
    else clearRef.current();
  }, [open, query, caseSensitive, regex]);

  useEffect(() => {
    lastSearch.query = query;
    lastSearch.caseSensitive = caseSensitive;
    lastSearch.regex = regex;
  }, [query, caseSensitive, regex]);

  // Wires the addon of a freshly opened terminal. The returned function
  // unwires it and must run before that terminal is disposed.
  const bind = useCallback((view: Terminal, search: SearchAddon, container: HTMLElement): () => void => {
    const subscription = search.onDidChangeResults((changed) => {
      setResult({ index: changed.resultIndex, total: changed.resultCount });
    });
    const options = (incremental: boolean) => {
      const style = getComputedStyle(container);
      const match = style.getPropertyValue("--ui-term-yellow").trim();
      const active = style.getPropertyValue("--ui-term-bright-yellow").trim();
      return {
        ...settingsRef.current,
        incremental,
        decorations: {
          matchBackground: match,
          matchBorder: active,
          matchOverviewRuler: active,
          activeMatchBackground: active,
          activeMatchBorder: match,
          activeMatchColorOverviewRuler: match,
        },
      };
    };
    const reset = () => {
      search.clearDecorations();
      view.clearSelection();
      setResult(noResult);
    };
    const run = (direction: 1 | -1, incremental: boolean) => {
      const query = queryRef.current;
      if (!validSearchPattern(query, settingsRef.current)) {
        reset();
        setInvalid(true);
        return;
      }
      setInvalid(false);
      if (query === "") {
        reset();
        return;
      }
      const topLineBefore = view.buffer.active.viewportY;
      selectingMatch.current = true;
      try {
        if (direction === 1) search.findNext(query, options(incremental));
        else search.findPrevious(query, options(false));
      } finally {
        selectingMatch.current = false;
      }
      showMatch((screen) => topLineShowing(screen, topLineBefore));
    };
    // showMatch は、選ばれている一致が画面の外か帯の下にあれば、スクロールするか帯を反対の端へ移して見せる。topLineOf は、
    // 今の画面のいちばん上の行を返す。
    const showMatch = (topLineOf: (screen: SearchScreen) => number) => {
      const bar = input.current?.parentElement;
      const screen = bar ? searchScreenOf(view, bar, { top: searchBarInset, bottom: bottomInset.current ?? 0 }) : null;
      if (screen === null) return;
      const topLine = topLineOf(screen);
      const place = placeShowingMatch(screen, edgesToTry(barEdgeRef.current, bottomInset.current !== null), topLine);
      if (place.topLine !== topLine) view.scrollToLine(place.topLine);
      setBarEdge(place.edge);
    };
    const selectMatch = ({ column, row, length }: SelectedMatch) => {
      selectingMatch.current = true;
      try {
        view.select(column, row, length);
      } finally {
        selectingMatch.current = false;
      }
    };
    let cancelShowing = () => {};
    resizeRef.current = (resize) => {
      if (!openRef.current) {
        resize();
        return;
      }
      const { cols, rows } = view;
      const cancel = resizeKeepingMatch(view, { resize, selectMatch, showMatch: () => showMatch(() => view.buffer.active.viewportY) });
      // 合わせ直しは、セルの寸法の端数が変わっただけでも、続けて呼ばれる。大きさが変わらなかったときは、前の
      // 合わせ直しが次のフレームに一致を見せるのを、取りやめない。
      if (view.cols === cols && view.rows === rows) return;
      cancelShowing();
      cancelShowing = cancel;
    };
    stepRef.current = (direction) => run(direction, false);
    refreshRef.current = () => run(1, true);
    clearRef.current = () => {
      reset();
      setInvalid(false);
      setBarEdge("top");
    };
    // 検索したままターミナルを組み立て直したら、新しいアドオンにも探す言葉を渡す。まだ何も書かれていなくても、
    // アドオンは出力を描くたびに探し直す。
    if (openRef.current) refreshRef.current();
    return () => {
      subscription.dispose();
      stepRef.current = () => {};
      refreshRef.current = () => {};
      clearRef.current = () => {};
      cancelShowing();
      resizeRef.current = (resize) => resize();
    };
  }, [bottomInset]);

  // resizeAround は、検索の今の一致を見せたまま、画面の大きさを変える resize を行う。
  const resizeAround = useCallback((resize: () => void) => resizeRef.current(resize), []);
  const step = useCallback((direction: 1 | -1) => stepRef.current(direction), []);
  const toggle = useCallback(() => setOpen((current) => !current), []);
  // Whether the search bar, rather than the terminal, holds keyboard focus.
  const hasFocus = useCallback(
    () => input.current?.parentElement?.contains(document.activeElement) === true,
    [],
  );
  const isSelectingMatch = useCallback(() => selectingMatch.current, []);
  const close = useCallback(() => {
    const focused = hasFocus();
    setOpen(false);
    if (focused) returnFocusRef.current();
  }, [hasFocus]);

  return {
    input,
    open,
    query,
    setQuery,
    caseSensitive,
    setCaseSensitive,
    regex,
    setRegex,
    invalid,
    result,
    barEdge,
    step,
    show,
    toggle,
    close,
    bind,
    resizeAround,
    hasFocus,
    isSelectingMatch,
  };
}

export type TerminalSearch = ReturnType<typeof useTerminalSearch>;
