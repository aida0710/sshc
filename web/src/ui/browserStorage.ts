// ブラウザの保存には、写しと、目の前の画面だけの値を置く。設定を読めないあいだに描くテーマ・さし色・表示言語の
// 写し、もう見せた更新の結果、ドラッグやクリックで変わる欄の幅や表示の形などである。プライベートウィンドウ、容量の
// 上限、会社の方針のどれでも断られることがあり、window.localStorage を読むだけで例外になることもある。何も保存
// できなくても、どの値も働かなければならない。ここの関数は、断られたことを「何も保存されていない」に変えて、
// 呼び出し側が try/catch を繰り返さずに済むようにする。キーの一覧と名前の決まりは browserStorageKeys.ts にある。

export function readStoredValue(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStoredValue(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Losing the preference is acceptable; it still applies for this page.
  }
}

// readTabValue、writeTabValue、forgetTabValue は、タブ1つのあいだだけ残る sessionStorage を扱う。断られたときの扱いは
// 上と同じ。
export function readTabValue(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeTabValue(key: string, value: string): void {
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    // 残せなくても、このページのあいだは使える。再読み込みで消えるだけである。
  }
}

export function forgetTabValue(key: string): void {
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // 触れない保存領域には、消すものが無い。
  }
}

export function forgetStoredValue(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Storage that cannot be reached holds nothing to forget.
  }
}
