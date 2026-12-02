export type Values = Record<string, string | number>;

// interpolate は、文の {name} を values の値にする。values に無い名前は、そのまま残す。
export function interpolate(template: string, values: Values | undefined): string {
  if (values === undefined) return template;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in values ? String(values[name]) : whole,
  );
}
