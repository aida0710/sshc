import { useEffect } from "react";
import { bootstrapTokenIn } from "../session/bootstrap";

// useSignInWithPastedURL は、サインインできなかった画面を開いたまま、新しいサインイン用のURLを同じタブのアドレス欄に
// 貼ったときに、そのURLで入り直す。変わるのがURLの # から後ろだけなので、ブラウザはページを読み込み直さない。
export function useSignInWithPastedURL(): void {
  useEffect(() => {
    const signInAgain = () => {
      if (bootstrapTokenIn(window.location) !== "") window.location.reload();
    };
    window.addEventListener("hashchange", signInAgain);
    return () => window.removeEventListener("hashchange", signInAgain);
  }, []);
}
