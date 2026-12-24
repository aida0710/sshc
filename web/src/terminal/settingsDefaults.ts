// プリセットは、既定と違う設定だけを書く。その「書いてあるものだけの形」と「既定を埋めた形」を、既定の表1つから行き来する。

type StoredValues<Values> = { readonly [Key in keyof Values]?: Values[Key] | undefined };

// withDefaults は、defaults の項目ごとに、stored に書いてある値か、無ければ既定の値を返す。stored のほかの項目は含めない。
export function withDefaults<Values extends object>(defaults: Values, stored: StoredValues<Values>): Values {
  const names = Object.keys(defaults) as (keyof Values)[];
  return Object.fromEntries(names.map((name) => [name, stored[name] ?? defaults[name]])) as Values;
}

// differencesFrom は、defaults の項目のうち、values の値が既定と違うものだけを返す。既定のままの項目は、値が undefined の
// 項目としても残さない。残すと、何も選んでいないプリセットが、選んだものがあると見なされる。
export function differencesFrom<Values extends object>(defaults: Values, values: Values): Partial<Values> {
  const names = Object.keys(defaults) as (keyof Values)[];
  return Object.fromEntries(names.filter((name) => values[name] !== defaults[name]).map((name) => [name, values[name]])) as Partial<Values>;
}
