import type { IconName } from "../ui/icons";

// programLooks は、セッションの名前の横に出す、前面のプログラム（sshc エンジンの presentation.program）の印と、
// 名前の書き方を決める。印は3種類ある。
// - logo: Devicon のロゴ（ui/program-icons/、MIT。OS のアイコンと同じく単色の CSS マスクで描く）
// - letter: ロゴを同梱できないもの（Claude Code・Codex・Gemini CLI は、各社のロゴの使い方の決まりがあり、
//   ライセンスで配れる素材が無い）の頭文字
// - icon: 製品のロゴが無い道具の、役割の分かる lucide のアイコン
// 知らないプログラムはターミナルのアイコンにする。印の有無で名前の位置が行ごとにずれないようにするためである。

export type ProgramMark = { logo: string } | { letter: string } | { icon: IconName };

export type ProgramLook = {
  mark: ProgramMark;
  // label は、名前の書き方である。無ければプログラムの名前のまま出す。
  label?: string;
};

const logos = import.meta.glob<string>("../ui/program-icons/*.svg", { eager: true, query: "?url", import: "default" });

function logo(name: string): ProgramMark {
  const source = logos[`../ui/program-icons/${name}.svg`];
  if (source === undefined) throw new Error(`no program icon named ${name}`);
  return { logo: source };
}

const terminalMark: ProgramMark = { icon: "terminal" };

// 名前（ProgramName が返す、実行ファイルかスクリプトの名前）ごとの見た目。同じ道具の別名（npx と npm、
// kubectl と k9s）は同じ印にする。
const looks: Record<string, ProgramLook> = {
  bash: { mark: logo("bash") },
  zsh: { mark: logo("zsh") },
  fish: { mark: { letter: "F" } },
  sh: { mark: terminalMark },
  dash: { mark: terminalMark },
  pwsh: { mark: logo("powershell") },
  powershell: { mark: logo("powershell") },
  claude: { mark: { letter: "C" }, label: "Claude Code" },
  codex: { mark: { letter: "Cx" }, label: "Codex" },
  gemini: { mark: { letter: "G" }, label: "Gemini CLI" },
  "gemini-cli": { mark: { letter: "G" }, label: "Gemini CLI" },
  vim: { mark: logo("vim") },
  vi: { mark: logo("vim") },
  nvim: { mark: logo("neovim"), label: "Neovim" },
  emacs: { mark: logo("emacs") },
  code: { mark: logo("vscode") },
  nano: { mark: { icon: "edit" } },
  git: { mark: logo("git") },
  lazygit: { mark: logo("git") },
  tig: { mark: logo("git") },
  gh: { mark: logo("github") },
  glab: { mark: logo("gitlab") },
  docker: { mark: logo("docker") },
  "docker-compose": { mark: logo("docker") },
  lazydocker: { mark: logo("docker") },
  kubectl: { mark: logo("kubernetes") },
  k9s: { mark: logo("kubernetes") },
  node: { mark: logo("nodejs") },
  npm: { mark: logo("npm") },
  npx: { mark: logo("npm") },
  pnpm: { mark: logo("pnpm") },
  yarn: { mark: logo("yarn") },
  bun: { mark: logo("bun") },
  bunx: { mark: logo("bun") },
  deno: { mark: logo("denojs") },
  vite: { mark: logo("vitejs") },
  python: { mark: logo("python") },
  ipython: { mark: logo("python") },
  pip: { mark: logo("python") },
  uv: { mark: logo("python") },
  poetry: { mark: logo("poetry") },
  jupyter: { mark: logo("jupyter") },
  pytest: { mark: logo("pytest") },
  go: { mark: logo("go") },
  cargo: { mark: logo("rust") },
  rustc: { mark: logo("rust") },
  make: { mark: { icon: "build" } },
  just: { mark: { icon: "build" } },
  cmake: { mark: logo("cmake") },
  ruby: { mark: logo("ruby") },
  irb: { mark: logo("ruby") },
  bundle: { mark: logo("ruby") },
  rails: { mark: logo("rails") },
  php: { mark: logo("php") },
  composer: { mark: logo("php") },
  artisan: { mark: logo("php") },
  java: { mark: logo("java") },
  gradle: { mark: logo("gradle") },
  mvn: { mark: logo("maven") },
  lua: { mark: logo("lua") },
  perl: { mark: logo("perl") },
  terraform: { mark: logo("terraform") },
  ansible: { mark: logo("ansible") },
  "ansible-playbook": { mark: logo("ansible") },
  gcloud: { mark: logo("googlecloud") },
  az: { mark: logo("azure") },
  psql: { mark: logo("postgresql") },
  mysql: { mark: logo("mysql") },
  "redis-cli": { mark: logo("redis") },
  sqlite3: { mark: logo("sqlite") },
  mongosh: { mark: logo("mongodb") },
  ssh: { mark: { icon: "connections" } },
  mosh: { mark: { icon: "connections" } },
  sftp: { mark: { icon: "connections" } },
  tmux: { mark: logo("tmux") },
  screen: { mark: terminalMark },
  htop: { mark: { icon: "diagnostics" } },
  btop: { mark: { icon: "diagnostics" } },
  top: { mark: { icon: "diagnostics" } },
  nvtop: { mark: { icon: "diagnostics" } },
  less: { mark: { icon: "fileText" } },
  man: { mark: { icon: "fileText" } },
  tail: { mark: { icon: "fileText" } },
};

// versionSuffix は、名前の後ろのバージョン（python3.12、pip3、node22）である。同じ道具として扱う。
const versionSuffix = /[0-9.]+$/;

// programLook は、プログラム program の見た目を返す。
export function programLook(program: string): ProgramLook {
  const name = program.toLowerCase();
  return looks[name] ?? looks[name.replace(versionSuffix, "")] ?? { mark: terminalMark };
}

// programLabel は、名前の書き方（Claude Code など）を返す。決めていなければ、プログラムの名前のまま。
export function programLabel(program: string): string {
  return programLook(program).label ?? program;
}
