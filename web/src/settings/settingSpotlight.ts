import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type AnimationEvent, type RefObject } from "react";
import { useReducedMotion } from "../theme/motionContext";
import type { SettingsItemRequest } from "./useSettingsItemRequest";

// 検索の結果や URL で開いた設定の項目（SettingsItemRequest）を、その項目の行へ届ける。行は自分のところへ画面を
// 動かし、1回だけ光る（index.css の [data-spotlight]）。光は、どの行を開いたかを伝えるためのもので、回ごとに1度
// だけにする。

type SettingSpotlightValue = {
  request: SettingsItemRequest | null;
  // claim は、その回の求めを最初に受け取った行にだけ true を返す。Terminal のタブを切り替えると行は作り直されるので、
  // 済んだ回の印は行ではなくここに持つ。
  claim: (serial: number) => boolean;
};

export const SettingSpotlightContext = createContext<SettingSpotlightValue>({ request: null, claim: () => false });

// useSettingSpotlightValue は、設定の画面が行へ渡す値を作る。
export function useSettingSpotlightValue(request: SettingsItemRequest | null): SettingSpotlightValue {
  const claimed = useRef(0);
  const claim = useCallback((serial: number) => {
    if (serial <= claimed.current) return false;
    claimed.current = serial;
    return true;
  }, []);
  return useMemo(() => ({ request, claim }), [request, claim]);
}

// useSettingsItemRequested は、今の求め。Terminal のページが、求められた項目のタブを開くために読む。
export function useSettingsItemRequested(): SettingsItemRequest | null {
  return useContext(SettingSpotlightContext).request;
}

// spotlightAnimation は index.css の光の動きの名前。終わったら印を外す。
const spotlightAnimation = "sshc-setting-spotlight";

type SettingAnchorProps<Anchor extends HTMLElement> = {
  ref: RefObject<Anchor | null>;
  "data-setting": string;
  "data-spotlight"?: "";
  onAnimationEnd: (event: AnimationEvent<Anchor>) => void;
};

// useSettingAnchor は、索引の項目（settingsItems.ts）の行に付ける印。求められたら、行を画面の真ん中へ動かして光らせる。
// Anchor は、印を付ける要素の型。
export function useSettingAnchor<Anchor extends HTMLElement = HTMLDivElement>(id: string): SettingAnchorProps<Anchor> {
  const { request, claim } = useContext(SettingSpotlightContext);
  const reducedMotion = useReducedMotion();
  const ref = useRef<Anchor>(null);
  const [lit, setLit] = useState(false);
  const requested = request?.id === id ? request.serial : null;

  useEffect(() => {
    if (requested === null || !claim(requested)) return;
    ref.current?.scrollIntoView?.({ block: "center", behavior: reducedMotion ? "auto" : "smooth" });
    setLit(true);
    // 求めの回ごとに1度だけ動く。動きを減らす設定が途中で変わっても、動かし直さない。
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [requested, claim]);

  return {
    ref,
    "data-setting": id,
    ...(lit ? { "data-spotlight": "" as const } : {}),
    onAnimationEnd: (event) => {
      if (event.target === event.currentTarget && event.animationName === spotlightAnimation) setLit(false);
    },
  };
}
