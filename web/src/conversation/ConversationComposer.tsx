import { useRef, useState, type ClipboardEvent, type KeyboardEvent, type RefObject } from "react";
import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { EdgeGlow } from "../ui/EdgeGlow";
import { Icon } from "../ui/icons";
import { isImeComposing } from "../ui/imeComposition";
import { matchingSlashCommands, type SlashCommand } from "./slashCommands";
import { attachableImageTypes } from "./claudeCodeImageHandOver";
import type { AttachedImage } from "./useAttachedImages";
import { useComposerLayout } from "./useComposerLayout";


// composerRadius は、カードの角丸（index.css の --radius-composer）である。縁をなぞる光（EdgeGlow）に渡す。
const composerRadius = 22;

// maximumComposerLines は、入力欄が文字に合わせて伸びる行数である。それより長い文は欄の中でスクロールし、
// 会話が画面の大半を保つ。
const maximumComposerLines = 6;

// 入力欄の案内は、送った文を何が受け取るかを言う。
const composerPlaceholders: Record<"ready" | "working" | "question" | "other", MessageKey> = {
  ready: "conversation.composerPlaceholder",
  working: "conversation.composerQueuePlaceholder",
  question: "conversation.composerAnswerPlaceholder",
  other: "conversation.composerAnswerFirstPlaceholder",
};

// fieldText は、文を打つ欄と、その高さを測る写しの欄に共通の、字の大きさと余白である。違うと測った高さがずれる。
// 大きさ・行の高さ・上下の余白は、チャットの見た目（conversationLook.ts）が板に置く CSS 変数で決め、1行の欄を
// タッチの決まり（index.css）の 44px にして、行をボタンの丸と同じ高さの真ん中に置く。スマホの入力欄を 16px にする
// index.css の決まりは layer の外にあるので、大きさは important で上書きする（変数はスマホでは 16px より小さくならない）。
const fieldText = "px-2 py-(--conversation-composer-padding) text-(length:--conversation-composer-text-size)! leading-(--conversation-composer-line-height)";

// cornerButton は、カードの左下と右下に置くボタンである。押せる範囲はタッチの決まりの 44px にし、見える丸（buttonDisc）は
// カードの中に収まる 36px にする。丸と欄のあいだの幅は、index.css の .sshc-composer-card の --composer-button-slot が決める。
const cornerButton = "absolute bottom-0 flex size-11 items-center justify-center rounded-full";
const buttonDisc = "flex size-9 items-center justify-center rounded-full";

// removeDisc は、付けた画像（56px）の角に出す、外すボタンの見える丸である。押せる範囲の 44px のまま丸を描くと、
// 画像の半分を覆う。
const removeDisc = "flex size-5 items-center justify-center rounded-full border border-line bg-card shadow-float";

// holdsTextBesideFiles は、貼り付けるものに、ファイルの名前のほかの文字があるかを返す。表計算のセルのコピーなどは、文字と、
// それを描いた画像の両方を持つので、ターミナルへの貼り付けと同じく文字を貼り付ける。ファイルをコピーしたときは、その名前が
// 文字としても入ることがある。
function holdsTextBesideFiles(pasted: DataTransfer): boolean {
  const fileNames = [...pasted.files].map((file) => file.name);
  return pasted.getData("text/plain").split(/[\r\n]+/u).some((line) => line !== "" && !fileNames.includes(line));
}

// ConversationComposer は、チャットの入力欄である。打った文は、ターミナルの Claude Code に貼り付けとして送る。
// 欄と、画像のボタンと、送信を1枚のカードに入れ、文が2行目に入るとボタンを欄の下の段に分けて、カードごと上へ伸ばす。
// Claude Code が作業しているあいだは、送信の代わりに止めるボタンが出て、文を打つと送信に戻る（送った文は Claude Code
// が順番を待たせる）。画像は、左下のボタンか、欄への貼り付けで付ける。
export function ConversationComposer({ field, text, sendable, placeholder, enterSends, working, stopping, awaiting, images, handingOverImages, fieldTextSize, onChange, onSubmit, onStop, onSendCommand, onAttachImages, onRemoveImage }: {
  // field は、文を打つ欄を入れる ref である。
  field: RefObject<HTMLTextAreaElement | null>;
  text: string;
  // sendable は、いま送れるかである。false のあいだも、文か画像があれば onSubmit は走り、送れない理由を知らせる。
  sendable: boolean;
  // placeholder は、送ることが文字を送る以外のこと（つなぎ直す）をするときの案内である。
  placeholder: string | undefined;
  // enterSends は、Enter が送るかである（改行は Shift+Enter）。そうでなければ Enter は改行し、Shift+Enter が送る。
  // Ctrl+Enter（macOS は ⌘+Enter）は、どちらでも送る。
  enterSends: boolean;
  working: boolean;
  // stopping は、止める操作を送って、止まるのを待っているかである。そのあいだは、もう一度止めさせない。
  stopping: boolean;
  // awaiting は、Claude Code がユーザーの返事を待っているときの、待っているものである。待っていなければ null。
  // 待っているあいだにターミナルへ送ったものは、その確認が受け取る。許可の確認では Enter が「はい」になるので、
  // 入力欄からは送らない。問いは打った文を答えとして受け取るので送れる。コマンドは、どちらのあいだも送らない。
  awaiting: "question" | "other" | null;
  // images は、付けた、まだ送っていない画像である。handingOverImages は、それを Claude Code に渡している最中か。
  images: readonly AttachedImage[];
  handingOverImages: boolean;
  // fieldTextSize は、欄の字の大きさ（CSS の値）である。字は板の CSS 変数で描くので、ここでは変わったときに欄の高さを
  // 測り直すために受け取る。
  fieldTextSize: string;
  onAttachImages: (images: readonly Blob[]) => void;
  onRemoveImage: (id: number) => void;
  onChange: (text: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  // onSendCommand は、スラッシュコマンドを送る。
  onSendCommand: (command: string, options: { opensMenu: boolean }) => void;
}) {
  const t = useTranslate();
  const imageChooser = useRef<HTMLInputElement>(null);

  const card = useRef<HTMLDivElement>(null);
  const mirror = useRef<HTMLTextAreaElement>(null);
  const shownPlaceholder = placeholder ?? t(composerPlaceholders[awaiting ?? (working ? "working" : "ready")]);
  // 文字に合わせて欄を伸ばす。CSS の field-sizing は、まだどのスマホのブラウザにもあるわけではなく、高さを動かせない。
  const layout = useComposerLayout({ card, field, mirror, text: text === "" ? shownPlaceholder : text, maximumLines: maximumComposerLines, textSize: fieldTextSize });
  // scrolledPastFirstLine は、欄の中の文を、先頭の行が上に隠れるところまでスクロールしているかである。
  const [scrolledPastFirstLine, setScrolledPastFirstLine] = useState(false);

  // 画像を渡しているあいだは、欄の文を変えさせず、重ねて送らせない。確認に答えるまでは、画像も付けさせない
  // （貼り付けた場所を、確認が答えとして受け取る）。
  const canSend = awaiting !== "other" && !handingOverImages;
  const canAttach = awaiting === null && !handingOverImages;
  // sentCount は、この欄から文か画像を送った回数である。送るたびに、カードの縁を光が1周して消える。
  const [sentCount, setSentCount] = useState(0);

  function submit() {
    // 文も画像も無いまま送ると、ターミナルには Enter だけが届き、問いへの返事を待つ Claude Code は1番目の選択肢を
    // 選んだと受け取る。空白と改行だけの文も、答えとして受け取られるか分からないので送らない。
    if (text.trim() === "" && images.length === 0) return;
    if (sendable) setSentCount((count) => count + 1);
    onSubmit();
  }

  function pasted(event: ClipboardEvent<HTMLTextAreaElement>) {
    const pastedImages = [...event.clipboardData.files].filter((file) => attachableImageTypes.includes(file.type));
    if (pastedImages.length === 0 || !canAttach || holdsTextBesideFiles(event.clipboardData)) return;
    event.preventDefault();
    onAttachImages(pastedImages);
  }

  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // 日本語の変換を確定する Enter では送らない。
    if (event.key !== "Enter" || isImeComposing(event)) return;
    const sends = event.ctrlKey || event.metaKey || (enterSends ? !event.shiftKey : event.shiftKey);
    if (!sends) return;
    event.preventDefault();
    if (canSend) submit();
  }

  function chooseCommand(command: SlashCommand) {
    onChange("");
    onSendCommand(command.name, command);
  }

  const suggestions = awaiting === null ? matchingSlashCommands(text) : [];
  const showsStop = working && text === "" && images.length === 0;
  return (
    <div className="px-2.5 pb-2.5 pt-1.5">
      <div className="pointer-events-auto mx-auto max-w-(--conversation-width)">
        {suggestions.length === 0 ? null : (
          <div role="listbox" aria-label={t("conversation.commands")} className="mb-2 overflow-hidden rounded-lg border border-line bg-card shadow-float">
            {suggestions.map((command) => (
              <button key={command.name} type="button" role="option" aria-selected={false} onClick={() => chooseCommand(command)}
                className="flex min-h-9 w-full items-center gap-3 border-b border-hairline px-3 text-left last:border-b-0 hover:bg-hover mobile-layout:min-h-11">
                <span className="shrink-0 font-mono text-ui text-ink">{command.name}</span>
                <span className="min-w-0 truncate text-xs text-ink-muted">{t(command.description)}</span>
              </button>
            ))}
          </div>
        )}
        {images.length === 0 ? null : (
          // 外す丸は画像の右上の角からはみ出すので、上と画像のあいだに、はみ出す分を空ける。
          <ul aria-label={t("conversation.attachedImages")} className="mb-2 flex flex-wrap gap-3 pt-2.5">
            {images.map((image) => (
              <li key={image.id} className="relative">
                <img src={image.previewURL} alt={t("conversation.image")} className="size-14 rounded-md border border-line object-cover shadow-float" />
                {/* 外すボタンは、中心を画像の右上の角に置く。押せる範囲はボタンの大きさ（スマホではタッチの決まりの 44px）で、
                    見える丸（removeDisc）は画像を隠さないよう小さくする。 */}
                {/* icon-button-exempt: 画像の角に重ねる、見える丸が押せる範囲より小さいボタン。 */}
                <button type="button" aria-label={t("conversation.removeImage")} disabled={handingOverImages} onClick={() => onRemoveImage(image.id)}
                  className="absolute right-0 top-0 flex size-6 -translate-y-1/2 translate-x-1/2 items-center justify-center rounded-full text-ink">
                  <span className={removeDisc}><Icon name="close" className="size-3" /></span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {/* 欄の地は少し透かし、裏へ流れた会話が見えるようにする。字が読めるよう、裏はぼかす。2段にするかは
            data-stacked で切り替え、動きは index.css の .sshc-composer-card が描く。 */}
        <div ref={card} data-stacked={layout.stacked} className="sshc-composer-card relative rounded-composer border border-line bg-card/75 px-1 shadow-float backdrop-blur-md">
          <textarea
            ref={field}
            rows={1}
            value={text}
            aria-label={t("conversation.composerField")}
            placeholder={shownPlaceholder}
            // 送る先はプログラムなので、打ったとおりに送る。
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            // 入力欄にはフォーカスの枠を出さない（ユーザーの判断、2026-12-03）。打つ場所はカーソルで分かる。
            data-focus-ring="none"
            // 上限を超えた文は欄の中でスクロールして読む。細い欄にスクロールバーは出さず、上に隠れた行があるあいだは
            // 上の端をぼかす（ユーザーの判断、2026-12-04）。
            data-lines-above={layout.overflowing && scrolledPastFirstLine}
            className={`sshc-composer-field ${fieldText} block min-h-11 resize-none border-0 bg-transparent text-ink [scrollbar-width:none] placeholder:text-ink-faint`}
            readOnly={handingOverImages}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={keyDown}
            onPaste={pasted}
            onScroll={(event) => {
              // 先頭へ戻しても、欄はカーソルに合わせて余白より少し下で止まることがある。先頭の行が半分より多く
              // 隠れたら、上に隠れた行があるとみなす。
              const element = event.currentTarget;
              const style = getComputedStyle(element);
              setScrolledPastFirstLine(element.scrollTop > Number.parseFloat(style.paddingTop) + Number.parseFloat(style.lineHeight) / 2);
            }}
          />
          {/* 欄の高さを測るための、見えない写しの欄（useComposerLayout）。読み上げにもフォーカスにも出さない。 */}
          <textarea ref={mirror} aria-hidden="true" tabIndex={-1} disabled rows={1}
            className={`${fieldText} pointer-events-none invisible absolute left-0 top-0 h-0 resize-none overflow-hidden border-0`} />
          {/* icon-button-exempt: 入力欄のカードの左下の丸いボタン（送信と同じ大きさ）。 */}
          <button type="button" aria-label={t("conversation.attachImage")} disabled={!canAttach} className={`${cornerButton} left-0 text-ink-muted disabled:opacity-50`}
            onClick={() => imageChooser.current?.click()}>
            <span className={buttonDisc}><Icon name="image" className="size-5" /></span>
          </button>
          <input ref={imageChooser} type="file" multiple className="hidden" accept={attachableImageTypes.join(",")}
            onChange={(event) => {
              const chosen = [...(event.target.files ?? [])];
              event.target.value = "";
              onAttachImages(chosen);
            }} />
          {showsStop ? (
            // icon-button-exempt: 入力欄のカードの右下の丸いボタン。止める印は四角で、アイコンではない。
            <button type="button" aria-label={t(stopping ? "conversation.stopping" : "conversation.stop")} disabled={stopping} onClick={onStop} className={`${cornerButton} right-0 disabled:opacity-50`}>
              <span className={`${buttonDisc} border border-line bg-card`}>
                <span aria-hidden="true" className="size-3 rounded-[2px] border-2 border-ink" />
              </span>
            </button>
          ) : (
            // icon-button-exempt: 入力欄の送信は、アクセントの色で塗った丸いボタンにする（スマホの入力欄の送信と同じ形）。
            <button type="button" aria-label={t("terminal.composerSend")} aria-disabled={!sendable} disabled={!canSend} onClick={submit}
              className={`${cornerButton} right-0 disabled:opacity-50 ${sendable ? "" : "opacity-50"}`}>
              <span className={`${buttonDisc} bg-accent text-accent-ink`}><Icon name="arrowUp" className="size-5" /></span>
            </button>
          )}
          {sentCount === 0 ? null : <EdgeGlow key={sentCount} radius={composerRadius} play="once" />}
        </div>
      </div>
    </div>
  );
}
