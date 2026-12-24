import { lazy, type ComponentType, type LazyExoticComponent } from "react";
import { CodeLoadError } from "./codeLoadError";

type ModuleWithDefault<Component> = { default: Component };

export type PreloadableComponent<Props extends object> = LazyExoticComponent<ComponentType<Props>> & {
  // preload fetches the component's code ahead of its first render. Calling it again does nothing more.
  preload: () => Promise<unknown>;
};

// alreadyLoaded hands React.lazy a module it already has. React.lazy waits for any promise, even a settled
// one, and draws the Suspense fallback for that frame; a thenable that calls back at once is read at once,
// so a page whose code was preloaded opens without its skeleton.
function alreadyLoaded<Component>(module: ModuleWithDefault<Component>): Promise<ModuleWithDefault<Component>> {
  const thenable = {
    then(onFulfilled: (value: ModuleWithDefault<Component>) => unknown) {
      onFulfilled(module);
      return thenable;
    },
  };
  return thenable as unknown as Promise<ModuleWithDefault<Component>>;
}

// lazyWithPreload は、コードを先に読み込める React.lazy である。描画のときに読み込めていなければ CodeLoadError になるので、
// CodeSuspense の中に置く。
export function lazyWithPreload<Props extends object>(
  load: () => Promise<ModuleWithDefault<ComponentType<Props>>>,
): PreloadableComponent<Props> {
  let loaded: ModuleWithDefault<ComponentType<Props>> | null = null;
  let loading: Promise<ModuleWithDefault<ComponentType<Props>>> | null = null;
  const preload = () => {
    // 失敗は残さず、描画のときにもう一度頼む。取りに行くかはブラウザしだいで、Chromium は、一度届かなかったファイルを
    // ページを再読み込みするまで取り直さない。
    loading ??= load().then(
      (module) => {
        loaded = module;
        return module;
      },
      (error: unknown) => {
        loading = null;
        throw new CodeLoadError(error);
      },
    );
    return loading;
  };
  const component = lazy(() => (loaded === null ? preload() : alreadyLoaded(loaded)));
  return Object.assign(component, { preload });
}
