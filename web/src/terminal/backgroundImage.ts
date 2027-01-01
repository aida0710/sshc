import { useEffect, useState } from "react";
import { apiClient } from "../api/client";
import { engineApiBase } from "../api/remoteEngines";
import { useEngineApis } from "../shell/engineApis";

async function backgroundImageURL(base: string, name: string): Promise<string> {
  const response = await apiClient.send(`${base}/terminal/backgrounds/${encodeURIComponent(name)}`, {
    method: "GET",
  });
  if (!response.ok) throw new Error("background_unreadable");
  const bytes = await response.blob();
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("background_unreadable"));
    reader.onerror = () => reject(new Error("background_unreadable"));
    reader.readAsDataURL(bytes);
  });
}

// BackgroundLibrary は、背景の画像を持つエンジンである。画像は、それを選んだ設定のエンジンのライブラリにある。
// thisMachine はプリセット（画面が読むのも、Settings の Terminal のページが編集するのも、このマシンのもの）が選んだ
// 画像、shownEngine は選んでいるリモートセッションのエンジンが持つ、接続ごとの見た目が選んだ画像である。
export type BackgroundLibrary = "thisMachine" | "shownEngine";

// useBackgroundImage は、library の背景の画像 name を描ける URL にする。
export function useBackgroundImage(name: string, library: BackgroundLibrary): string {
  const [url, setURL] = useState("");
  const shownRunTarget = useEngineApis().runTarget;
  const base = engineApiBase(library === "thisMachine" ? null : shownRunTarget);
  useEffect(() => {
    if (name === "") {
      setURL("");
      return;
    }
    let live = true;
    void backgroundImageURL(base, name)
      .then((next) => {
        if (live) setURL(next);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [base, name]);
  return url;
}
