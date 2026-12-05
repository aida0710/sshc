import { useSyncExternalStore } from "react";

// usePageVisible は、ページが隠れていない（ほかのタブやアプリの裏に回っていない）かを返し、変わったら描き直す。
export function usePageVisible(): boolean {
  return useSyncExternalStore(watchPageVisibility, isPageVisible, () => true);
}

function watchPageVisibility(onChange: () => void): () => void {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

function isPageVisible(): boolean {
  return document.visibilityState !== "hidden";
}
