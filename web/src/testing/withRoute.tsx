import type { ComponentType } from "react";
import { useSectionRoute, type BrowserLocation, type NavigateLocationOptions, type NavigationBlocker } from "../routing/useSectionRoute";

export type RouteProps = {
  location?: BrowserLocation;
  onNavigateLocation?: (url: string, options?: NavigateLocationOptions) => boolean | void;
  onNavigationBlockerChange?: ((blocker: NavigationBlocker | null) => void) | undefined;
};

// withRoute は、開いているものを URL に持つ画面を、App と同じく useSectionRoute につなぐ。画面を単体で描くテストで、
// 開く・戻る・破棄の確認を、アプリと同じ URL と履歴で動かすためのものである。テストの前に、URL を画面の場所に合わせる。
export function withRoute<Props extends RouteProps>(Page: ComponentType<Props>) {
  return function RoutedPage(props: Omit<Props, keyof RouteProps>) {
    const { location, navigateLocation, setNavigationBlocker } = useSectionRoute();
    const routeProps: RouteProps = { location, onNavigateLocation: navigateLocation, onNavigationBlockerChange: setNavigationBlocker };
    return <Page {...({ ...props, ...routeProps } as unknown as Props)} />;
  };
}
