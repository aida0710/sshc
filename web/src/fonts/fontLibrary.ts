import { ApiError } from "../api/client";
import { fontsApi, type DownloadableFont, type FontsApi } from "../api/fonts";
import { downloadedFontFamily } from "./downloadedFontFamily";

// 取得しているあいだに、進み具合を読み直す間隔。0.5秒なら、数字が止まって見えない。
const progressIntervalMilliseconds = 500;
// 一覧かフォントのファイルを読めなかったとき（sshc エンジンの再起動中など）に、読み直すまでの間隔。
const retryIntervalMilliseconds = 5_000;

export type FontLibrarySnapshot = {
  // fonts は、選べるフォントの一覧。まだ読んでいなければ null。
  readonly fonts: readonly DownloadableFont[] | null;
  // drawable は、ブラウザに登録し終えて、今すぐ描けるフォントの名前。
  readonly drawable: ReadonlySet<string>;
};

export type FontLibrary = {
  subscribe(listener: () => void): () => void;
  snapshot(): FontLibrarySnapshot;
  // refresh は一覧を読み直す。取得はしない。読んでいる途中なら、それを待つ。
  refresh(): Promise<void>;
  download(name: string): Promise<void>;
  remove(name: string): Promise<void>;
  // prepare は、フォント name がこのマシンにあれば、ブラウザで描けるようにする。無ければ何もしない。読めなければ、
  // あとで読み直す。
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
  let nextRead: ReturnType<typeof setTimeout> | null = null;
  let reading: Promise<void> | null = null;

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
    if (nextRead !== null) clearTimeout(nextRead);
    nextRead = null;
    if (fonts.some((font) => font.status === "downloading")) readAgainAfter(progressIntervalMilliseconds);
  }

  // readAgainAfter は、一覧を読めるまで、interval おきに読み直す。エンジンが答えて断ったとき（ロック中など）は、
  // 読み直しても同じなのでやめる。次に描くことになったときか、設定の画面を開いたときに読む。
  function readAgainAfter(interval: number) {
    if (nextRead !== null) return;
    nextRead = setTimeout(() => {
      nextRead = null;
      void refresh().catch((error: unknown) => { if (!engineRefused(error)) readAgainAfter(interval); });
    }, interval);
  }

  function refresh(): Promise<void> {
    reading ??= api.fonts().then(received).finally(() => { reading = null; });
    return reading;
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
    let filesRead = false;
    const loading = readFiles(api, font).then((files) => {
      filesRead = true;
      return loadFaces(font, files);
    });
    registrations.set(font.name, loading);
    try {
      const faces = await loading;
      // 読んでいるあいだに消されたら、登録しない。
      if (registrations.get(font.name) !== loading) return;
      for (const face of faces) set.add(face);
      publish({ drawable: new Set([...current.drawable, font.name]) });
    } catch (error) {
      // ファイルは読めたのにブラウザが描けないフォントは、読み直しても同じなので、登録できなかった記録を残す。
      if (filesRead || registrations.get(font.name) !== loading) return;
      registrations.delete(font.name);
      if (!engineRefused(error)) readAgainAfter(retryIntervalMilliseconds);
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
      if (current.fonts === null) {
        try {
          await refresh();
        } catch (error) {
          if (!engineRefused(error)) readAgainAfter(retryIntervalMilliseconds);
          return;
        }
      }
      const font = current.fonts?.find((candidate) => candidate.name === name);
      if (font?.status === "downloaded") await register(font);
    },
  };
}

function engineRefused(error: unknown): boolean {
  return error instanceof ApiError;
}

type FaceFile = { face: DownloadableFont["faces"][number]; contents: ArrayBuffer };

async function readFiles(api: FontsApi, font: DownloadableFont): Promise<FaceFile[]> {
  return await Promise.all(font.faces.map(async (face) => ({ face, contents: await api.file(face.digest) })));
}

async function loadFaces(font: DownloadableFont, files: readonly FaceFile[]): Promise<FontFace[]> {
  return await Promise.all(files.map(({ face, contents }) => new FontFace(downloadedFontFamily(font.name), contents, {
    weight: face.weight,
    style: face.italic ? "italic" : "normal",
  }).load()));
}

export const fontLibrary = createFontLibrary(fontsApi, () => document.fonts);
