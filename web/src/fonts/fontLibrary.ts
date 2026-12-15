import { fontsApi, type DownloadableFont, type FontsApi } from "../api/fonts";
import { downloadedFontFamily } from "./downloadedFontFamily";

// 取得しているあいだに、進み具合を読み直す間隔。0.5秒なら、数字が止まって見えない。
const progressIntervalMilliseconds = 500;

export type FontLibrarySnapshot = {
  // fonts は、選べるフォントの一覧。まだ読んでいなければ null。
  readonly fonts: readonly DownloadableFont[] | null;
  // drawable は、ブラウザに登録し終えて、今すぐ描けるフォントの名前。
  readonly drawable: ReadonlySet<string>;
};

export type FontLibrary = {
  subscribe(listener: () => void): () => void;
  snapshot(): FontLibrarySnapshot;
  // refresh は一覧を読み直す。取得はしない。
  refresh(): Promise<void>;
  download(name: string): Promise<void>;
  remove(name: string): Promise<void>;
  // prepare は、フォント name がこのマシンにあれば、ブラウザで描けるようにする。無ければ何もしない。
  prepare(name: string): Promise<void>;
};

// createFontLibrary は、フォントの一覧と、ブラウザに登録したフォントを持つ。フォントのファイルは数 MB あるので、
// 一覧を読んだだけでは読まず、描くことになったもの（prepare）だけを読む。
export function createFontLibrary(api: FontsApi, fontSet: () => FontFaceSet | undefined): FontLibrary {
  let current: FontLibrarySnapshot = { fonts: null, drawable: new Set() };
  const listeners = new Set<() => void>();
  // wanted は、描くことになったフォント。あとからダウンロードが終わったら、そこで登録する。
  const wanted = new Set<string>();
  const registrations = new Map<string, Promise<FontFace[]>>();
  let progressTimer: ReturnType<typeof setTimeout> | null = null;

  function publish(next: Partial<FontLibrarySnapshot>) {
    current = { ...current, ...next };
    for (const listener of listeners) listener();
  }

  function received(fonts: readonly DownloadableFont[]) {
    publish({ fonts });
    for (const font of fonts) {
      if (font.status !== "downloaded") unregister(font.name);
      else if (wanted.has(font.name)) void register(font);
    }
    if (progressTimer !== null) clearTimeout(progressTimer);
    progressTimer = null;
    if (fonts.some((font) => font.status === "downloading")) readProgressLater();
  }

  // 1回読めなくても、ダウンロードは続いている。次の間隔でまた読む。
  function readProgressLater() {
    progressTimer = setTimeout(() => { void refresh().catch(readProgressLater); }, progressIntervalMilliseconds);
  }

  async function refresh() {
    received(await api.fonts());
  }

  // register は、フォントを登録し終えるまで待つ。同じフォントの登録が始まっていれば、それを待つ。
  async function register(font: DownloadableFont) {
    const set = fontSet();
    if (set === undefined) return;
    const underway = registrations.get(font.name);
    if (underway !== undefined) {
      await underway.catch(() => undefined);
      return;
    }
    const loading = loadFaces(api, font);
    registrations.set(font.name, loading);
    try {
      const faces = await loading;
      // 読んでいるあいだに消されたら、登録しない。
      if (registrations.get(font.name) !== loading) return;
      for (const face of faces) set.add(face);
      publish({ drawable: new Set([...current.drawable, font.name]) });
    } catch {
      // 読めなければ次のフォントで描いたままにし、次に一覧を読んだときにもう一度試す。
      if (registrations.get(font.name) === loading) registrations.delete(font.name);
    }
  }

  function unregister(name: string) {
    const loading = registrations.get(name);
    if (loading === undefined) return;
    registrations.delete(name);
    void loading.then((faces) => { for (const face of faces) fontSet()?.delete(face); }).catch(() => undefined);
    publish({ drawable: new Set([...current.drawable].filter((drawn) => drawn !== name)) });
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    snapshot: () => current,
    refresh,
    async download(name) { received(await api.download(name)); },
    async remove(name) { received(await api.remove(name)); },
    async prepare(name) {
      wanted.add(name);
      if (current.fonts === null) await refresh();
      const font = current.fonts?.find((candidate) => candidate.name === name);
      if (font?.status === "downloaded") await register(font);
    },
  };
}

async function loadFaces(api: FontsApi, font: DownloadableFont): Promise<FontFace[]> {
  return await Promise.all(font.faces.map(async (face) => {
    const loaded = new FontFace(downloadedFontFamily(font.name), await api.file(face.digest), {
      weight: face.weight,
      style: face.italic ? "italic" : "normal",
    });
    return await loaded.load();
  }));
}

export const fontLibrary = createFontLibrary(fontsApi, () => document.fonts);
