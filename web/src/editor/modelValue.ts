import { keepLineEndings } from "./lineEndings";

// EditedModel は、connectModelValue が使う Monaco のモデル（ITextModel）の一部である。
type EditedModel = {
  getValue(eol?: undefined, preserveBOM?: boolean): string;
  setValue(value: string): void;
  onDidChangeContent(listener: (event: { isFlush: boolean }) => void): { dispose(): void };
};

// ModelValue は、親の value と、それを映す Monaco のモデルのつながりである。
export type ModelValue = {
  // follow は、親が自分で置いた value（sshcエンジンから読み直した文など）をモデルに入れる。
  follow: (value: string) => void;
  dispose: () => void;
};

// connectModelValue は、value で作ったモデルを親の value とつなぎ、打って変わった文を onChange で知らせる。
//
// Monaco は、混在する改行コードを多いほうに統一し、BOM を外して持つ。モデルの文をそのまま親の value と比べると、
// 開いただけで変わったことになり、保存すると触っていない行まで書き換わる。そこで、モデルの文に当たる元の書式の文を
// contents に持ち、比べるときも知らせるときもこれを使う。
export function connectModelValue(model: EditedModel, value: string, onChange: (value: string) => void): ModelValue {
  const shownText = () => model.getValue(undefined, true);
  let placed = { value, shown: shownText() };
  let contents = value;
  // reports は、onChange で知らせた文のうち、まだ value として戻ってきていないもの（古い順）である。React は、
  // ユーザーがさらに打ったあとに古い知らせを描くことがある。それをモデルに入れると、あとから打った分が消え、
  // カーソルが先頭へ移る。
  let reports: string[] = [];

  function contentsAfterEdit(): string {
    const shown = shownText();
    // 元に戻す操作で、置いたときの文まで戻った。
    if (shown === placed.shown) return placed.value;
    // Monaco が書式を変えていなければ、モデルの文がそのままファイルの文である。
    return placed.shown === placed.value ? shown : keepLineEndings(contents, shown);
  }

  const subscription = model.onDidChangeContent((event) => {
    // setValue で入れた文は、親が既に持っている。
    if (event.isFlush) return;
    contents = contentsAfterEdit();
    reports.push(contents);
    onChange(contents);
  });

  return {
    follow(next) {
      const report = reports.indexOf(next);
      if (report !== -1) {
        reports.splice(0, report + 1);
        return;
      }
      if (next !== contents) {
        model.setValue(next);
        placed = { value: next, shown: shownText() };
        contents = next;
      }
      reports = [];
    },
    dispose: () => subscription.dispose(),
  };
}
