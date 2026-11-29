import { dirname, relative, resolve, sep } from "node:path";

// ほかの最上位のディレクトリ（src/terminal、src/shell など）の、下の階層のファイルを直に import しない。片方の
// ディレクトリから、もう片方の内部を深く import すると、内部を動かしたときに関わりの無い所が壊れる。ほかの場所
// からも使うものは、最上位のディレクトリの直下に入口を置くか、共有する場所（最上位のディレクトリ）へ移す
// （AGENTS.md「1つのファイルには1つの責務」と、~/.claude の決まり）。同じ最上位のディレクトリの中は自由に読む。

const sourceMarker = `${sep}src${sep}`;

// sourceRoot は、file を含む src のディレクトリである。src の外のファイルなら null。
function sourceRoot(file) {
  const index = file.lastIndexOf(sourceMarker);
  return index < 0 ? null : file.slice(0, index + sourceMarker.length - 1);
}

// deepDirectory は、importer から specifier を読むのが深い import なら、読む先のディレクトリ（src/ からの相対）を返す。
function deepDirectory(importer, specifier) {
  if (!specifier.startsWith(".")) return null;
  const target = resolve(dirname(importer), specifier);
  const root = sourceRoot(target);
  if (root === null) return null;
  const parts = relative(root, target).split(sep);
  if (parts.length < 3) return null;
  const importerTop = sourceRoot(importer) === root ? relative(root, importer).split(sep)[0] : null;
  return importerTop === parts[0] ? null : parts.slice(0, -1).join("/");
}

export const noDeepImport = {
  meta: {
    type: "problem",
    messages: {
      deep: "`{{specifier}}` は src/{{directory}} の内部を指している。最上位のディレクトリの直下の入口から読むか、共有する場所へ移す。",
    },
  },
  create(context) {
    const check = (source) => {
      if (source?.type !== "Literal" || typeof source.value !== "string") return;
      const directory = deepDirectory(context.filename, source.value);
      if (directory !== null) context.report({ node: source, messageId: "deep", data: { specifier: source.value, directory } });
    };
    return {
      ImportDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => check(node.source),
      ExportAllDeclaration: (node) => check(node.source),
      ImportExpression: (node) => check(node.source),
    };
  },
};
