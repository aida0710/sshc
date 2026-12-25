import { createContext } from "react";

// SwipeAwayContext は、浮かべた知らせを指で払って消せるかである。決めるのは shell/NoticeSwipeProvider.tsx。
export const SwipeAwayContext = createContext(false);
