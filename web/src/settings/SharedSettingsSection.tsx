import type { ReactNode } from "react";
import { PageSection } from "../ui/page";
import { SettingScopeTag } from "./SettingScopeTag";

// SharedSettingsSection は、プリセットのページの中に置く、全体の設定のまとまりである。ページの見出しのバッジは
// プリセットを指すので、この中の項目だけはどのマシンにも効くことを、まとまりの見出しの横で言う。
export function SharedSettingsSection({ heading, children }: { heading: string; children: ReactNode }) {
  return <PageSection heading={heading} scope={<SettingScopeTag scope="allMachines" />}>{children}</PageSection>;
}
