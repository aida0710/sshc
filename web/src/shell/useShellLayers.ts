import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Section } from "../routing/sectionRoute";
import type { InspectorContent } from "../ui/Inspector";
import { isDismissibleLayerOpen, useDismissibleLayer } from "../ui/useDismissibleLayer";
import { closeTopAndroidBackStop } from "../ui/useAndroidBackStop";
import { dropTextSelection } from "../ui/textSelection";
import { useMediaQuery } from "../ui/useMediaQuery";

// Below Tailwind's lg breakpoint the layout has no third column, so the
// inspector opens over the section as a modal layer.
const inspectorOverlayQuery = "(max-width: 1023px)";

const androidBackEvent = "sshc-android-back";

function focusedElement(): HTMLElement | null {
  return document.activeElement instanceof HTMLElement ? document.activeElement : null;
}

type ShellLayersOptions = {
  mobileLayout: boolean;
  ready: boolean;
  section: Section | null;
  // onBackWithoutLayer receives Android's Back when no layer, menu or sheet is open; it calls preventDefault on the
  // event when it handles it, and the app otherwise goes back in the page's history.
  onBackWithoutLayer: (event: Event) => void;
};

// useShellLayers は、画面の枠の上に一時的に開く3つの層（ナビゲーション、
// インスペクタ、コマンドパレット）の開閉と、閉じたときにフォーカスを返す先を持つ。
// Android の戻るボタンは、開いている層を上から1つ閉じる。開いている層も、メニューやシート（useDismissibleLayer）
// も無ければ、ページの中で開いている部分（useAndroidBackStop）を閉じ、次に選んでいる文字を外す。それも無ければ
// onBackWithoutLayer に渡す。
// 層の判断と同じ受け手で渡すのは、別の受け手にすると、どちらが先に呼ばれるかが受け手を付け直した順で変わるため。
export function useShellLayers({ mobileLayout, ready, section, onBackWithoutLayer }: ShellLayersOptions) {
  const [navigationOpen, setNavigationOpen] = useState(false);
  const navigationPanelRef = useRef<HTMLElement>(null);
  const navigationTriggerRef = useRef<HTMLButtonElement>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspector, setInspector] = useState<InspectorContent>(null);
  const inspectorPanelRef = useRef<HTMLElement>(null);
  const inspectorTriggerRef = useRef<HTMLButtonElement>(null);
  const inspectorIsOverlay = useMediaQuery(inspectorOverlayQuery);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const commandPaletteReturnFocusRef = useRef<HTMLElement>(null);

  useDismissibleLayer({
    open: navigationOpen,
    containerRefs: [navigationPanelRef, navigationTriggerRef],
    onDismiss: () => setNavigationOpen(false),
    returnFocusRef: navigationTriggerRef,
    trapFocus: mobileLayout,
  });
  useDismissibleLayer({
    open: inspectorOpen && inspector !== null && inspectorIsOverlay,
    containerRefs: [inspectorPanelRef, inspectorTriggerRef],
    onDismiss: () => setInspectorOpen(false),
    closeOnOutside: false,
    returnFocusRef: inspectorTriggerRef,
    initialFocusRef: inspectorPanelRef,
    trapFocus: true,
  });

  useEffect(() => {
    if (!ready) setCommandPaletteOpen(false);
  }, [ready]);

  // Each section offers its own inspector, if any.
  useEffect(() => {
    setInspector(null);
  }, [section]);

  // Kept as the page was last drawn, not as an effect after it: a Back pressed between the drawing and the effect would
  // otherwise reach the handler of the drawing before (one that still saw the app starting, and did nothing).
  const backWithoutLayer = useRef(onBackWithoutLayer);
  backWithoutLayer.current = onBackWithoutLayer;

  useEffect(() => {
    function closeTopLayer(event: Event) {
      if (commandPaletteOpen) {
        event.preventDefault();
        setCommandPaletteOpen(false);
      } else if (navigationOpen) {
        event.preventDefault();
        setNavigationOpen(false);
      } else if (inspectorOpen) {
        event.preventDefault();
        setInspectorOpen(false);
      } else if (!isDismissibleLayerOpen()) {
        if (closeTopAndroidBackStop() || dropTextSelection()) event.preventDefault();
        else backWithoutLayer.current(event);
      }
    }
    window.addEventListener(androidBackEvent, closeTopLayer);
    return () => window.removeEventListener(androidBackEvent, closeTopLayer);
  }, [commandPaletteOpen, inspectorOpen, navigationOpen]);

  const closeNavigation = useCallback(() => setNavigationOpen(false), []);

  // The palette gives focus back to what had it when it opened.
  // パレットは、押した処理の中で描き終える（flushSync）。描いたときに入力欄へ入るフォーカス（CommandPalette の
  // raisesKeyboard）が押した処理の中で済み、スマホのブラウザがキーボードを出す。
  const openPalette = useCallback(() => {
    commandPaletteReturnFocusRef.current = focusedElement();
    flushSync(() => setCommandPaletteOpen(true));
  }, []);

  // ナビゲーションを重ねて開いている（スマホの組み方）ときは、ナビゲーションが後ろで閉じて［検索］も消えるので、
  // ナビゲーションを開いたボタンへ返す。PC の組み方ではサイドバーが残るので、押した［検索］へ返す。ナビゲーションを
  // 開いたボタンは PC の組み方では隠れていて、そこへ返すとフォーカスが body に落ちる。
  const openPaletteFromNavigation = useCallback(() => {
    commandPaletteReturnFocusRef.current = navigationOpen ? navigationTriggerRef.current : focusedElement();
    flushSync(() => {
      setNavigationOpen(false);
      setCommandPaletteOpen(true);
    });
  }, [navigationOpen]);

  return {
    navigationOpen,
    setNavigationOpen,
    closeNavigation,
    navigationPanelRef,
    navigationTriggerRef,
    inspector,
    setInspector,
    inspectorOpen,
    setInspectorOpen,
    inspectorPanelRef,
    inspectorTriggerRef,
    commandPaletteOpen,
    closePalette: () => setCommandPaletteOpen(false),
    commandPaletteReturnFocusRef,
    openPalette,
    openPaletteFromNavigation,
  };
}
