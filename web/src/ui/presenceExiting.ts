import { createContext } from "react";

// PresenceExitingContext は、Presence の中の知らせが、消える動きの途中かである。
export const PresenceExitingContext = createContext(false);
