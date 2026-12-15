#!/usr/bin/env python3
"""ダウンロードする前のフォントの見本を、字の輪郭だけの SVG に書き出す。

Settings のフォントのカードは、まだ取得していないフォントの形もここで作った絵で見せる。フォントそのものは同梱しない。
取得元・大きさ・SHA-256 は internal/fontlibrary/catalogue.go から読み、一致したファイルだけを使う。フォントを足すか
新しくしたら、次を実行する（取得に通信するので、make generate には入れていない）:

    pip install fonttools
    python3 scripts/fonts/generate-font-samples.py
"""
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from urllib.parse import quote
from urllib.request import urlopen
import re

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parents[2]
CATALOGUE = ROOT / "internal/fontlibrary/catalogue.go"
OUTPUT = ROOT / "web/public/font-samples"

# 見本の文。web/src/fonts/fontSample.ts の文と同じにする（web/src/fonts/fontSample.test.ts が比べる）。
# フォントに無い字は描かない（画面ではほかのフォントが描く字なので、そのフォントの見本ではない）。
SAMPLES = {"UseTerminal": "Il1 O0 {}[] 永あア", "UseInterface": "接続先の設定 web-I1 db-O0"}

# 絵の座標は1字の大きさを 1000 とし、ベースラインの上に 950、下に 300 を取る（カードの1行の高さ 1.25em と同じ）。
EM = 1000
ABOVE_BASELINE = 950
BELOW_BASELINE = 300
REGULAR_WEIGHT = 400

COMMIT = re.compile(r'sourceCommit = "(?P<commit>[0-9a-f]{40})"')
FAMILY = re.compile(
    r'\{Name: "(?P<name>[^"]+)", Label: "[^"]+", Use: (?P<use>\w+), Faces: \[\]Face\{\s*'
    r'\{Path: "(?P<path>[^"]+)", Bytes: \d+, SHA256: "(?P<digest>[0-9a-f]{64})"'
)


def download(commit, path, digest):
    with urlopen(f"https://raw.githubusercontent.com/google/fonts/{commit}/{quote(path)}") as response:
        contents = response.read()
    if sha256(contents).hexdigest() != digest:
        raise SystemExit(f"{path}: 一覧の SHA-256 と一致しない")
    return contents


def regular(contents):
    font = TTFont(BytesIO(contents))
    if "fvar" in font:
        font = instantiateVariableFont(font, {"wght": REGULAR_WEIGHT})
    return font


def draw(font, text):
    glyphs = font.getGlyphSet()
    names = font.getBestCmap()
    scale = EM / font["head"].unitsPerEm
    pen = SVGPathPen(glyphs, ntos=lambda number: str(round(number)))
    x = 0
    for character in "".join(character for character in text if ord(character) in names).rstrip():
        glyph = glyphs[names[ord(character)]]
        glyph.draw(TransformPen(pen, (scale, 0, 0, -scale, x, ABOVE_BASELINE)))
        x += glyph.width * scale
    height = ABOVE_BASELINE + BELOW_BASELINE
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {round(x)} {height}" width="{round(x)}" height="{height}">'
        f'<path d="{pen.getCommands()}"/></svg>\n'
    )


def main():
    catalogue = CATALOGUE.read_text(encoding="utf-8")
    commit = COMMIT.search(catalogue)["commit"]
    OUTPUT.mkdir(exist_ok=True)
    for family in FAMILY.finditer(catalogue):
        font = regular(download(commit, family["path"], family["digest"]))
        (OUTPUT / f"{family['name']}.svg").write_text(draw(font, SAMPLES[family["use"]]), encoding="utf-8")


if __name__ == "__main__":
    main()
