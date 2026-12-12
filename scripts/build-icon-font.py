"""Builds resources/semaphore-ci-icons.woff: an icon font with the Semaphore logo, for use in the
status bar as `$(semaphore-ci-logo)` (see `contributes.icons` in package.json). The status bar only
shows icons from fonts. Icon fonts have one colour, so both halves of the logo end up in the colour
of the status bar text.

Run from the repository root after changing resources/semaphoreci.svg:

    python scripts/build-icon-font.py
"""

import re
from xml.etree import ElementTree

from fontTools.fontBuilder import FontBuilder  # type: ignore
from fontTools.pens.t2CharStringPen import T2CharStringPen  # type: ignore
from fontTools.pens.transformPen import TransformPen  # type: ignore
from fontTools.svgLib.path import parse_path  # type: ignore

SOURCE = "resources/semaphoreci.svg"
OUTPUT = "resources/semaphore-ci-icons.woff"
GLYPH_NAME = "semaphore-ci-logo"
# The first code point of the Private Use Area. Must match `fontCharacter` in package.json.
CODE_POINT = 0xE000
UNITS_PER_EM = 1000
# Empty space on the left and right of the logo, in font units.
MARGIN = 30


def main():
    svg = ElementTree.parse(SOURCE).getroot()
    _, _, width, height = (float(v) for v in svg.attrib["viewBox"].split())
    paths = [
        el.attrib["d"] for el in svg.iter() if re.sub(r"\{.*\}", "", el.tag) == "path"
    ]

    # Fit the logo to the width of the em square and centre it vertically. SVG coordinates go
    # down, font coordinates go up: flip the y axis.
    scale = (UNITS_PER_EM - 2 * MARGIN) / width
    y_offset = (UNITS_PER_EM + height * scale) / 2
    transform = (scale, 0, 0, -scale, MARGIN, y_offset)

    pen = T2CharStringPen(UNITS_PER_EM, None)
    for d in paths:
        parse_path(d, TransformPen(pen, transform))
    logo = pen.getCharString()

    empty = T2CharStringPen(UNITS_PER_EM, None).getCharString()

    builder = FontBuilder(UNITS_PER_EM, isTTF=False)
    builder.setupGlyphOrder([".notdef", GLYPH_NAME])
    builder.setupCharacterMap({CODE_POINT: GLYPH_NAME})
    builder.setupCFF(
        "SemaphoreCIIcons",
        {"FullName": "Semaphore CI Icons"},
        {".notdef": empty, GLYPH_NAME: logo},
        {},
    )
    builder.setupHorizontalMetrics(
        {".notdef": (UNITS_PER_EM, 0), GLYPH_NAME: (UNITS_PER_EM, 0)}
    )
    builder.setupHorizontalHeader(ascent=UNITS_PER_EM, descent=0)
    builder.setupNameTable({"familyName": "Semaphore CI Icons", "styleName": "Regular"})
    builder.setupOS2(
        sTypoAscender=UNITS_PER_EM,
        sTypoDescender=0,
        usWinAscent=UNITS_PER_EM,
        usWinDescent=0,
    )
    builder.setupPost()
    builder.font.flavor = "woff"
    builder.save(OUTPUT)


if __name__ == "__main__":
    main()
