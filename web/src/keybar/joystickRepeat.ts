import type { InterfaceSettings } from "../settings/settingsStore";
import type { JoystickDirection } from "./joystickDirection";

// ジョイスティックを倒し続けたときの繰り返し。設定のプリセットの画面の設定（InterfaceSettings）に置く。
export type JoystickRepeat = {
  // 1回目の矢印から、繰り返し始めるまでの待ち。
  delayMilliseconds: number;
  // 上下と左右に倒し続けたとき、1秒に送る矢印の数。
  verticalPerSecond: number;
  horizontalPerSecond: number;
};

// 既定の値。待ちは Android のキーの長押しの繰り返し（ViewConfiguration の 400ms）と同じにする。上下は、Claude Code
// の選択肢や履歴を1つずつ目で追える速さにし、左右は、行の中でカーソルを運ぶので速くする。
export const defaultJoystickRepeat: JoystickRepeat = {
  delayMilliseconds: 400,
  verticalPerSecond: 8,
  horizontalPerSecond: 20,
};

// joystickRepeatOf は、プリセットの画面の設定が選んだ繰り返しである。選んでいない値は既定の値にする。
export function joystickRepeatOf(settings: InterfaceSettings): JoystickRepeat {
  return {
    delayMilliseconds: settings.joystickRepeatDelayMilliseconds ?? defaultJoystickRepeat.delayMilliseconds,
    verticalPerSecond: settings.joystickVerticalRepeatsPerSecond ?? defaultJoystickRepeat.verticalPerSecond,
    horizontalPerSecond: settings.joystickHorizontalRepeatsPerSecond ?? defaultJoystickRepeat.horizontalPerSecond,
  };
}

// repeatIntervalMilliseconds は、direction へ倒し続けたときの、矢印と矢印のあいだである。
export function repeatIntervalMilliseconds(direction: JoystickDirection, repeat: JoystickRepeat): number {
  const perSecond = direction === "ArrowUp" || direction === "ArrowDown" ? repeat.verticalPerSecond : repeat.horizontalPerSecond;
  return 1000 / perSecond;
}
