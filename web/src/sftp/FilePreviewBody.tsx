import { FilePreviewImage } from "./FilePreviewImage";
import { FilePreviewLoading } from "./FilePreviewLoading";
import { FilePreviewMedia } from "./FilePreviewMedia";
import { FilePreviewRefusal } from "./FilePreviewRefusal";
import { loadMonacoEditor } from "../editor/loadMonacoEditor";
import type { PreviewSwipeHandler } from "./previewSwipe";
import type { FilePreviewState } from "./useFilePreview";
import { CodeSuspense } from "../ui/CodeSuspense";
import { lazyWithPreload } from "../ui/lazyWithPreload";

const MonacoEditor = lazyWithPreload(() => loadMonacoEditor().then(({ MonacoEditor }) => ({ default: MonacoEditor })));

function ignoreEdit() {}

// FilePreviewBody draws a preview that is loading, loaded or refused. An idle
// preview draws nothing; the caller knows what to show before one is asked.
//
// Text is shown in the editor, read-only, so source files get the same
// colours as when they are edited. Markdown stays source: rendering it would
// need a renderer this preview does not otherwise need.
//
// onDownload, when given, is offered under a refusal (FilePreviewRefusal).
// swipes, when given, takes a finger's swipe across a fitted image or video.
export function FilePreviewBody({ preview, path, name, onDownload, swipes }: {
  preview: FilePreviewState;
  path: string;
  name: string;
  onDownload?: (() => void) | undefined;
  swipes?: PreviewSwipeHandler;
}) {
  switch (preview.kind) {
    case "idle":
      return null;
    case "loading":
      return <FilePreviewLoading />;
    case "image":
      return <FilePreviewImage key={preview.url} url={preview.url} name={name} swipes={swipes} />;
    case "text":
      return (
        <CodeSuspense fallback={<FilePreviewLoading />}>
          <MonacoEditor path={path} value={preview.contents} onChange={ignoreEdit} readOnly />
        </CodeSuspense>
      );
    case "media":
      return <FilePreviewMedia key={preview.url} element={preview.element} url={preview.url} name={name} onDownload={onDownload} swipes={swipes} />;
    case "unavailable":
      return <FilePreviewRefusal reason={preview.reason} onDownload={onDownload} />;
  }
}
