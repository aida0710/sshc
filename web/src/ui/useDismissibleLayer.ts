import { useLayoutEffect, useRef, type RefObject } from "react";
import { isDetailsSummary } from "./detailsSummary";
import { isElementVisible } from "./elementVisibility";
import { isImeComposing } from "./imeComposition";
import { noticePosition } from "./noticePositionPrototype";
import { focusRaisesKeyboard } from "./softKeyboard";
import { notifyAndroidBackClosersChanged } from "./androidBackClosers";

export type DismissReason = "outside" | "escape" | "android-back" | "superseded";

// OutsideDismissal は、外側を押したとき、いつ閉じるか。
// - press: 押した瞬間。後ろを覆わないメニューに使う。
// - click: 押して離したとき。後ろを覆う地を持つダイアログとシートに使う。押した瞬間に地を消すと、スマホのブラウザは、
//   離した指のクリックを、地の後ろにあった部品（Home の接続先のカードなど）へ届ける。
type OutsideDismissal = "press" | "click";

type Layer = {
  id: symbol;
  containers: () => readonly (HTMLElement | null)[];
  dismiss: (reason: DismissReason) => void;
  // false の間は、Escape・戻る操作・外側のクリックで閉じず、フォーカスも動かさない。
  dismissible: () => boolean;
  closeOnOutside: boolean;
  outsideDismissal: OutsideDismissal;
  restoreFocus: () => HTMLElement | null;
  initialFocus: () => HTMLElement | null;
  trapFocus: boolean;
};

const layers: Layer[] = [];

const keyboardOwnerAttribute = "data-keyboard-owner";

// エディタやターミナルのように、キーを自分で使う領域に付ける。レイヤーが使うEscapeとTabも、
// この中で押したものは先にその領域へ渡す。エディタはEscapeで検索欄や補完を閉じ、Tabで
// インデントする。ターミナルはどちらもシェルへ送る。使われずにdocumentまで届いたときだけ、
// Escapeは最前面のレイヤーを閉じ、Tabはフォーカスをレイヤーの中で回す。
export const keyboardOwnerProps = { [keyboardOwnerAttribute]: "" } as const;

export function insideKeyboardOwner(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(`[${keyboardOwnerAttribute}]`) !== null;
}

const noticeStackAttribute = "data-notice-stack";

// アプリの知らせを積む場所（ToastProvider）に付ける。知らせはダイアログより手前に出て、ダイアログを開いたままでも
// ［取り消す］や×を押せる。この中を押しても、ダイアログの外側を押したことにはしない。
export const noticeStackProps = { [noticeStackAttribute]: "" } as const;

function insideNoticeStack(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(`[${noticeStackAttribute}]`) !== null;
}

function topLayer(): Layer | undefined {
  return layers[layers.length - 1];
}

// isDismissibleLayerOpen tells whether a menu, sheet or dialog is open to take Android's Back. A listener of the
// same event that acts only when nothing else will must ask: listeners of an event sent to window are not called
// capture first in every browser, so this module's listener may come after it.
export function isDismissibleLayerOpen(): boolean {
  return layers.length > 0;
}

function focusableElements(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>(
    'a[href], button, input, select, textarea, summary, [tabindex]',
  )].filter((element) => !element.hasAttribute("disabled") && element.tabIndex >= 0 && isElementVisible(element));
}

function focusableElementsOf(layer: Layer): HTMLElement[] {
  return layer.containers().flatMap((container) => container === null ? [] : focusableElements(container));
}

// firstControl は、最初のフォーカスを入れる先を指定していないレイヤーで、それを入れる部品である。補足を開く折りたたみの
// 見出しは、ほかに部品があれば選ばない。
function firstControl(layer: Layer): HTMLElement | null {
  const focusable = focusableElementsOf(layer);
  return focusable.find((element) => !isDetailsSummary(element)) ?? focusable[0] ?? null;
}

// The element to focus in a layer that opens. In place of a text field on a phone it is the panel, so a form or a
// dialog opens with the keyboard down and all of it in sight.
function focusTargetKeepingKeyboardDown(layer: Layer, target: HTMLElement | null): HTMLElement | null {
  return focusRaisesKeyboard(target) ? layer.containers()[0] ?? null : target;
}

function giveFocusBack(target: HTMLElement | null) {
  if (target?.isConnected === true && !focusRaisesKeyboard(target)) target.focus();
}

// pressedOutside は、外側を押し始めたが、まだ離していないレイヤー（outsideDismissal が click のもの）。中で押し始めて
// 外で離したとき（文字の選択など）に閉じないよう、押し始めた所を覚える。
let pressedOutside: Layer | null = null;

function isOutside(layer: Layer, target: EventTarget | null): boolean {
  return target instanceof Node && !layer.containers().some((container) => container?.contains(target) === true);
}

function handlePressOutside(event: PointerEvent) {
  pressedOutside = null;
  const layer = topLayer();
  if (layer === undefined || !layer.closeOnOutside || !layer.dismissible() || !isOutside(layer, event.target)) return;
  // 試作の案A。ナビゲーションの外に積んだ知らせを押すと、押した瞬間にナビゲーションが閉じて知らせが上へ移り、
  // ［取り消す］も×も押したことにならない。
  if (noticePosition === "bottom" && insideNoticeStack(event.target)) return;
  if (layer.outsideDismissal === "press") layer.dismiss("outside");
  else if (!insideNoticeStack(event.target)) pressedOutside = layer;
}

function handleClickOutside(event: MouseEvent) {
  const layer = pressedOutside;
  pressedOutside = null;
  if (layer === null || layer !== topLayer() || !layer.dismissible() || !isOutside(layer, event.target)) return;
  // 閉じるためのクリックは、地を描いた部品の親（React の木では行やカードのことがある）へ届けない。
  event.stopPropagation();
  layer.dismiss("outside");
}

// hasFocusableAhead は、active からTab（backwardsならShift+Tab）で進む先が、focusableに残っているかを返す。active が
// focusableに入っていないこともある。ブラウザは、あふれてスクロールできる枠にも、tabindexなしでフォーカスを入れる。
function hasFocusableAhead({ focusable, active, backwards }: { focusable: readonly HTMLElement[]; active: Element; backwards: boolean }): boolean {
  const ahead = backwards ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
  return focusable.some((element) => (active.compareDocumentPosition(element) & ahead) !== 0);
}

// フォーカスを閉じ込めるレイヤーでは、最後の要素からのTabを最初の要素へ、最初の要素からの
// Shift+Tabを最後の要素へ回す。レイヤーの外と枠そのものにあるフォーカスは、レイヤーの中の要素へ移す。
function keepTabInLayer(layer: Layer, event: KeyboardEvent) {
  if (!layer.trapFocus) return;
  const containers = layer.containers();
  const focusable = focusableElementsOf(layer);
  const first = focusable[0] ?? containers[0] ?? null;
  const last = focusable[focusable.length - 1] ?? first;
  if (first === null || last === null) return;
  const active = document.activeElement;
  const insideLayer = active !== null && containers.some((container) => container !== active && container?.contains(active) === true);
  if (insideLayer && hasFocusableAhead({ focusable, active, backwards: event.shiftKey })) return;
  event.preventDefault();
  (event.shiftKey ? last : first).focus();
}

// レイヤーが使うキーを最前面のレイヤーで扱う。Tabはフォーカスをレイヤーの中で回し、Escapeは
// レイヤーを閉じる。stopOtherListenersは、閉じるのに使ったEscapeを押された要素へ届けないときに付ける。
function routeKeyToLayer(layer: Layer, event: KeyboardEvent, { stopOtherListeners }: { stopOtherListeners: boolean }) {
  if (isImeComposing(event)) return;
  if (event.key === "Tab") {
    keepTabInLayer(layer, event);
    return;
  }
  if (event.key !== "Escape") return;
  event.preventDefault();
  if (stopOtherListeners) event.stopImmediatePropagation();
  dismissAndRestoreFocus(layer, "escape");
}

// captureで、押された要素より先に扱う。キーを自分で使う領域の中で押されたものは、先にその領域へ
// 渡すので、ここでは扱わずにhandleKeyUnusedByKeyboardOwnerへ任せる。
function handleKeyOutsideKeyboardOwner(event: KeyboardEvent) {
  const layer = topLayer();
  if (layer === undefined || insideKeyboardOwner(event.target)) return;
  routeKeyToLayer(layer, event, { stopOtherListeners: true });
}

// MonacoとxtermはDOMのlistenerで、使ったキーの伝播を止める（Monacoの検索欄はTabの既定の動作を
// 止めるだけ）。既定の動作を止められずにdocumentのbubbleまで届いたものは、領域が使わなかったキー。
// 押された要素はもう通っているので、ほかのlistenerは止めない。
function handleKeyUnusedByKeyboardOwner(event: KeyboardEvent) {
  const layer = topLayer();
  if (layer === undefined || event.defaultPrevented || !insideKeyboardOwner(event.target)) return;
  routeKeyToLayer(layer, event, { stopOtherListeners: false });
}

function dismissAndRestoreFocus(layer: Layer, reason: DismissReason) {
  // 閉じないのにフォーカスだけ開いた元へ戻すと、開いたままのダイアログから離れる。
  if (!layer.dismissible()) return;
  const returnTarget = layer.restoreFocus();
  layer.dismiss(reason);
  queueMicrotask(() => giveFocusBack(returnTarget));
}

// A late terminal connection or background widget must not take focus from a modal.
function keepModalFocus(event: FocusEvent) {
  const index = layers.reduce((found, candidate, position) => candidate.trapFocus ? position : found, -1);
  const layer = layers[index];
  if (layer === undefined || !(event.target instanceof Node)) return;
  if (layers.slice(index).some((candidate) => candidate.containers().some((container) => container?.contains(event.target as Node)))) return;
  focusTargetKeepingKeyboardDown(layer, layer.initialFocus() ?? layer.containers()[0] ?? null)?.focus();
}

function dismissForAndroidBack(event: Event) {
  const layer = topLayer();
  if (layer === undefined) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  dismissAndRestoreFocus(layer, "android-back");
}

function listen() {
  if (layers.length !== 1) return;
  document.addEventListener("pointerdown", handlePressOutside, true);
  document.addEventListener("click", handleClickOutside, true);
  document.addEventListener("keydown", handleKeyOutsideKeyboardOwner, true);
  document.addEventListener("keydown", handleKeyUnusedByKeyboardOwner);
  document.addEventListener("focusin", keepModalFocus, true);
  window.addEventListener("sshc-android-back", dismissForAndroidBack, true);
}

function unlisten() {
  if (layers.length !== 0) return;
  document.removeEventListener("pointerdown", handlePressOutside, true);
  document.removeEventListener("click", handleClickOutside, true);
  document.removeEventListener("keydown", handleKeyOutsideKeyboardOwner, true);
  document.removeEventListener("keydown", handleKeyUnusedByKeyboardOwner);
  document.removeEventListener("focusin", keepModalFocus, true);
  window.removeEventListener("sshc-android-back", dismissForAndroidBack, true);
}

export function useDismissibleLayer({
  open,
  containerRefs,
  onDismiss,
  dismissible = true,
  closeOnOutside = true,
  outsideDismissal = "press",
  returnFocusRef,
  initialFocusRef,
  raisesKeyboard = false,
  trapFocus = false,
}: {
  open: boolean;
  containerRefs: readonly RefObject<HTMLElement | null>[];
  onDismiss: (reason: DismissReason) => void;
  dismissible?: boolean;
  closeOnOutside?: boolean;
  outsideDismissal?: OutsideDismissal;
  returnFocusRef?: RefObject<HTMLElement | null>;
  initialFocusRef?: RefObject<HTMLElement | null>;
  // raisesKeyboard は、検索のように、開くタップが打つためのものであるレイヤーに付ける。最初のフォーカスを、スマホでも
  // initialFocusRef の入力欄に入れる。スマホのブラウザにはタップの処理の中でフォーカスした欄にしかキーボードを出さない
  // ものがあるので、開く側はタップの処理の中で描き終える（flushSync）。
  raisesKeyboard?: boolean;
  trapFocus?: boolean;
}) {
  const id = useRef(Symbol("dismissible-layer"));
  const containers = useRef(containerRefs);
  const dismiss = useRef(onDismiss);
  const canDismiss = useRef(dismissible);
  const returnFocus = useRef(returnFocusRef);
  const initialFocus = useRef(initialFocusRef);
  containers.current = containerRefs;
  dismiss.current = onDismiss;
  canDismiss.current = dismissible;
  returnFocus.current = returnFocusRef;
  initialFocus.current = initialFocusRef;

  // Registered while React commits the layer, not after it paints: a layer
  // that appears on its own (an offer that arrives, a menu) can be shown before
  // a passive effect runs, and an Escape pressed then would go nowhere.
  useLayoutEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const layer: Layer = {
      id: id.current,
      containers: () => containers.current.map((ref) => ref.current),
      dismiss: (reason) => dismiss.current(reason),
      dismissible: () => canDismiss.current,
      closeOnOutside,
      outsideDismissal,
      restoreFocus: () => returnFocus.current?.current ?? opener,
      initialFocus: () => initialFocus.current?.current ?? null,
      trapFocus,
    };
    // React clears element refs before running effect cleanup. Keep the mounted
    // nodes so a close-button unmount can still tell that it owned focus.
    const mountedContainers = layer.containers();
    const previous = topLayer();
    // A menu opened inside a modal belongs to that modal. Keep its parent
    // mounted so Back/Escape can dismiss the menu before closing the sheet.
    const nested = previous?.trapFocus === true && opener !== null &&
      previous.containers().some((container) => container?.contains(opener));
    if (!nested) previous?.dismiss("superseded");
    layers.push(layer);
    listen();
    notifyAndroidBackClosersChanged();
    if (trapFocus) {
      const target = layer.initialFocus() ?? firstControl(layer) ?? layer.containers()[0] ?? null;
      (raisesKeyboard ? target : focusTargetKeepingKeyboardDown(layer, target))?.focus();
    }
    return () => {
      const returnTarget = layer.restoreFocus();
      const index = layers.findIndex((candidate) => candidate.id === layer.id);
      if (index >= 0) layers.splice(index, 1);
      unlisten();
      notifyAndroidBackClosersChanged();
      // A close button or a successful submit unmounts the layer without going
      // through Escape. Restore only if focus was still owned by this layer;
      // an outside click or a replacement layer keeps its newly chosen focus.
      queueMicrotask(() => {
        const current = document.activeElement;
        const stillOwned = current instanceof Node && mountedContainers.some((container) => container?.contains(current) === true);
        if (current === document.body || stillOwned) giveFocusBack(returnTarget);
      });
    };
  }, [closeOnOutside, open, outsideDismissal, raisesKeyboard, trapFocus]);
}
