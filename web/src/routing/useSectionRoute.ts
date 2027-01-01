import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  parseSectionPath,
  sectionPath,
  type Section,
  type SectionRoute,
} from "./sectionRoute";

export type BrowserLocation = {
  pathname: string;
  search: string;
};

export type NavigateLocationOptions = {
  replace?: boolean;
  // stepBack は、開いたものを閉じて url（一覧など）へ戻るときに付ける。すぐ前の項目が url なら履歴を1つ戻り、違えば
  // 今の項目を url に置き換える。閉じたものを履歴に残すと、次の「戻る」でまた開いてしまうため。
  stepBack?: boolean;
};

// LeaveRequest は、今の画面を離れてよいかの問い合わせである。afterDiscard は、下書きを破棄すると決めたときに、その場所へ
// 移る代わりに続けること（リモートセッションの切り替えなど）。画面は continueAfterDiscard で続ける。
export type LeaveRequest = BrowserLocation & { afterDiscard?: () => void };

export type NavigationBlocker = (next: LeaveRequest) => boolean;

// LocationPresenter は、出す場所を切り替える。新しい場所を知らせる change を呼び、それを包むこともある（Android の
// 戻るジェスチャーのあとのフェード）。replaced は、切り替えが今の履歴の項目を置き換えたかどうか（ページが自分の
// 場所を整えるとき、Android の戻るで区画の一番上を開くとき）。
export type LocationPresenter = (
  change: () => void,
  transition: { from: BrowserLocation; to: BrowserLocation; replaced: boolean },
) => void;

const presentAtOnce: LocationPresenter = (change) => change();

const navigationPointKey = "__sshcNavigationPoint";
// previousLocationKey は、積んだ項目に、その1つ前の項目の場所を残す。ブラウザは前の項目の URL を教えないため。
const previousLocationKey = "__sshcPreviousLocation";

function navigationPoint(state: unknown): number | null {
  if (typeof state !== "object" || state === null) return null;
  const point = (state as Record<string, unknown>)[navigationPointKey];
  return typeof point === "number" && Number.isSafeInteger(point) ? point : null;
}

function stateAtNavigationPoint(state: unknown, point: number): Record<string, unknown> {
  const previous = typeof state === "object" && state !== null && !Array.isArray(state)
    ? state as Record<string, unknown>
    : {};
  return { ...previous, [navigationPointKey]: point };
}

function previousLocation(state: unknown): unknown {
  return typeof state === "object" && state !== null ? (state as Record<string, unknown>)[previousLocationKey] : undefined;
}

function pushEntry(url: string, point: number) {
  const previous = `${window.location.pathname}${window.location.search}`;
  window.history.pushState({ [navigationPointKey]: point, [previousLocationKey]: previous }, "", url);
}

function readLocation(): BrowserLocation {
  return { pathname: window.location.pathname, search: window.location.search };
}

export function useSectionRoute({ present = presentAtOnce }: { present?: LocationPresenter } = {}): {
  route: SectionRoute;
  location: BrowserLocation;
  navigate: (section: Section) => boolean;
  navigateLocation: (url: string, options?: NavigateLocationOptions) => boolean;
  // mayLeaveFor は、出している画面を section へ離れてよいかを、移らずに尋ねる。画面に保存していない下書きがあれば
  // false を返し、画面は破棄してよいかを確かめる。破棄すると決めたら、section へは移らず、afterDiscard を行う。
  mayLeaveFor: (section: Section, afterDiscard: () => void) => boolean;
  setNavigationBlocker: (blocker: NavigationBlocker | null) => void;
  // hasEntryBefore tells whether the page's history has an entry of sshc before this one; on the first entry,
  // going back would leave sshc (or, in the Android app, do nothing).
  hasEntryBefore: () => boolean;
  // currentLocation は、最後に知らせた場所。location は、ページがそこに描かれてから追いつくが、presenter がそれを
  // 遅らせることがある（Android の戻るジェスチャーのあとのフェードは、前のページの絵を撮ってから新しいページを
  // 描く）。今ページがどこにあるかで動くもの（Android の戻るなど）は、こちらを読む。
  currentLocation: () => BrowserLocation;
} {
  const [location, setLocation] = useState<BrowserLocation>(readLocation);
  const locationRef = useRef(location);
  const blockerRef = useRef<NavigationBlocker | null>(null);
  const navigationPointRef = useRef<number | null>(null);
  const restoringPointRef = useRef<number | null>(null);
  // refusedMoveRef は、blocker が止めた履歴の移動（「戻る」など）の行き先。破棄を確かめたあとに同じ場所へ移るときは、
  // 新しい項目を積まずに、止めた移動をやり直す。
  const refusedMoveRef = useRef<{ url: string; point: number } | null>(null);
  // requestedMoveRef は、ブラウザに頼んだ履歴の移動の行き先。popstate が届くまで今の項目は変わらないので、その間に
  // もう一度押されたボタンで、頼んだ数だけ余分に戻らないようにする。
  const requestedMoveRef = useRef<string | null>(null);
  const route = useMemo(() => parseSectionPath(location.pathname), [location.pathname]);

  // present is a function that does not change between renders (a module's function), as publish is kept.
  const publish = useCallback((next: BrowserLocation, { replaced = false } = {}) => {
    const from = locationRef.current;
    locationRef.current = next;
    refusedMoveRef.current = null;
    // 頼んだ移動より先に別の場所へ移ると、ブラウザは頼んだ移動をやめることがあり、popstate は届かない。
    requestedMoveRef.current = null;
    present(() => setLocation(next), { from, to: next, replaced });
  }, [present]);

  const setNavigationBlocker = useCallback((blocker: NavigationBlocker | null) => {
    blockerRef.current = blocker;
  }, []);

  useEffect(() => {
    let initialPoint = navigationPoint(window.history.state);
    if (initialPoint === null) {
      initialPoint = 0;
      window.history.replaceState(stateAtNavigationPoint(window.history.state, initialPoint), "");
    }
    navigationPointRef.current = initialPoint;

    const synchronize = () => {
      requestedMoveRef.current = null;
      const current = readLocation();
      const currentPoint = navigationPoint(window.history.state);
      if (restoringPointRef.current !== null && currentPoint === restoringPointRef.current) {
        navigationPointRef.current = currentPoint;
        restoringPointRef.current = null;
        return;
      }
      const next = parseSectionPath(current.pathname);
      const candidate = next.kind === "section" && !next.canonical
        ? { pathname: next.canonicalPath, search: current.search }
        : current;
      if (blockerRef.current !== null && !blockerRef.current(candidate)) {
        const previous = locationRef.current;
        const previousPoint = navigationPointRef.current;
        if (previousPoint !== null && currentPoint !== null && previousPoint !== currentPoint) {
          restoringPointRef.current = previousPoint;
          refusedMoveRef.current = { url: `${candidate.pathname}${candidate.search}`, point: currentPoint };
          window.history.go(previousPoint - currentPoint);
          return;
        }
        window.history.replaceState(
          stateAtNavigationPoint(window.history.state, previousPoint ?? 0),
          "",
          `${previous.pathname}${previous.search}`,
        );
        return;
      }
      if (currentPoint !== null) navigationPointRef.current = currentPoint;
      if (next.kind === "section" && !next.canonical) {
        window.history.replaceState(
          stateAtNavigationPoint(window.history.state, navigationPointRef.current ?? 0),
          "",
          `${next.canonicalPath}${current.search}`,
        );
        publish({ pathname: next.canonicalPath, search: current.search });
        return;
      }
      publish(current);
    };

    synchronize();
    window.addEventListener("popstate", synchronize);
    return () => window.removeEventListener("popstate", synchronize);
  }, [publish]);

  const navigate = useCallback((section: Section) => {
    const path = sectionPath(section);
    const nextLocation = { pathname: path, search: "" };
    if (blockerRef.current !== null && !blockerRef.current(nextLocation)) return false;
    const replaced = window.location.pathname === path;
    if (replaced) {
      if (window.location.search !== "" || window.location.hash !== "") {
        window.history.replaceState(
          stateAtNavigationPoint(window.history.state, navigationPointRef.current ?? 0),
          "",
          path,
        );
      }
    } else {
      const point = (navigationPointRef.current ?? 0) + 1;
      pushEntry(path, point);
      navigationPointRef.current = point;
    }
    publish(nextLocation, { replaced });
    return true;
  }, [publish]);

  const mayLeaveFor = useCallback((section: Section, afterDiscard: () => void) => {
    return blockerRef.current === null || blockerRef.current({ pathname: sectionPath(section), search: "", afterDiscard });
  }, []);

  const navigateLocation = useCallback((url: string, options: NavigateLocationOptions = {}) => {
    const target = new URL(url, window.location.origin);
    if (target.origin !== window.location.origin) throw new Error("external navigation is not allowed");
    const nextLocation = { pathname: target.pathname, search: target.search };
    if (blockerRef.current !== null && !blockerRef.current(nextLocation)) return false;
    const next = `${target.pathname}${target.search}`;
    const current = `${window.location.pathname}${window.location.search}`;
    if (next === current) return true;
    if (requestedMoveRef.current === next) return true;
    const refusedMove = refusedMoveRef.current;
    if (refusedMove?.url === next && navigationPointRef.current !== null) {
      requestedMoveRef.current = next;
      window.history.go(refusedMove.point - navigationPointRef.current);
      return true;
    }
    if (options.stepBack === true && previousLocation(window.history.state) === next) {
      requestedMoveRef.current = next;
      window.history.back();
      return true;
    }
    const replaced = options.replace === true || options.stepBack === true;
    if (replaced) {
      window.history.replaceState(
        stateAtNavigationPoint(window.history.state, navigationPointRef.current ?? 0),
        "",
        next,
      );
    } else {
      const point = (navigationPointRef.current ?? 0) + 1;
      pushEntry(next, point);
      navigationPointRef.current = point;
    }
    publish(nextLocation, { replaced });
    return true;
  }, [publish]);

  const hasEntryBefore = useCallback(() => (navigationPointRef.current ?? 0) > 0, []);
  const currentLocation = useCallback(() => locationRef.current, []);

  return { route, location, navigate, navigateLocation, mayLeaveFor, setNavigationBlocker, hasEntryBefore, currentLocation };
}
