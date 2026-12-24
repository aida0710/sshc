import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { SearchAddon } from "@xterm/addon-search";
import type { Terminal } from "@xterm/xterm";
import { matchesShortcut, shortcutsBlocked } from "../keyconfig/bindings";
import { currentBindings } from "../keyconfig/presets";
import { validSearchPattern, type TerminalSearchSettings } from "./search";
import { scrollMatchClearOfBar } from "./searchMatchScroll";

export type TerminalSearchResult = { index: number; total: number };

const noResult: TerminalSearchResult = { index: -1, total: 0 };

// The last search of the page, which the next search starts from, in any
// session. It stays in memory: a query can hold a secret seen on the screen.
const lastSearch = { query: "", caseSensitive: false, regex: false };

// Search state for one terminal view. The xterm instance is recreated with
// the session, so the addon is bound from inside the terminal effect; the
// query and settings live in refs as well so the bound callbacks read the
// latest values without that effect re-running.
export function useTerminalSearch({ shortcutActive, covered = false, onOpenRefused, region, returnFocus }: {
  // When set, the shortcut is owned regardless of focus; otherwise only
  // while focus is inside the region.
  shortcutActive: boolean | undefined;
  // covered は、チャットがターミナルを覆っているかである。検索の欄も見つけた行も覆いの後ろになるので、開かず、開いて
  // いれば閉じる。
  covered?: boolean;
  // onOpenRefused は、覆われているあいだに、コマンドの検索から開こうとしたことを受け取る。
  onOpenRefused?: () => void;
  region: RefObject<HTMLElement | null>;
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
      const bar = input.current?.parentElement;
      if (bar) scrollMatchClearOfBar(view, bar, topLineBefore);
    };
    stepRef.current = (direction) => run(direction, false);
    refreshRef.current = () => run(1, true);
    clearRef.current = () => {
      reset();
      setInvalid(false);
    };
    // 検索したままターミナルを組み立て直したら、新しいアドオンにも探す言葉を渡す。まだ何も書かれていなくても、
    // アドオンは出力を描くたびに探し直す。
    if (openRef.current) refreshRef.current();
    return () => {
      subscription.dispose();
      stepRef.current = () => {};
      refreshRef.current = () => {};
      clearRef.current = () => {};
    };
  }, []);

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
    step,
    show,
    toggle,
    close,
    bind,
    hasFocus,
    isSelectingMatch,
  };
}

export type TerminalSearch = ReturnType<typeof useTerminalSearch>;
