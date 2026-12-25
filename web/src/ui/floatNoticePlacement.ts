import { createContext } from "react";

// FloatNoticePlacement は、浮かべた知らせを積んだ端である。出入りの動きの向き（index.css の .sshc-float-notice）と、
// 上下に払って消せる向き（useSwipeAway）が、この端で決まる。
export type FloatNoticePlacement = "top" | "bottom";

// FloatNoticePlacementContext は、知らせを積む場所が、中の知らせ（FloatNotice）へ、どちらの端かを伝える。
export const FloatNoticePlacementContext = createContext<FloatNoticePlacement>("bottom");
