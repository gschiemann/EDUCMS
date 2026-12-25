"""Cuts the board fonts down to what a sign needs, as woff2 beside this file.

    python3 cut-fonts.py <repository root> <folder with the two Google Fonts files>

Needs fontTools and brotli (cut with fontTools 4.60.2). It keeps the Latin
characters of every European language and of Vietnamese, the weights the boards
use, and the kerning, ligature and numeral features. Copyright and licence stay
in each file's name table; OFL.txt holds the notices.

Sources: the four fonts of the commercial-touch boards in this repository, the
italics of the renderer's @fontsource-variable packages, and from Google
Fonts CormorantGaramond[wght].ttf (sha256 b20b7d96...) and
Fraunces[SOFT,WONK,opsz,wght].ttf (sha256 177ff6c0...).
"""
import io
import os
import sys

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

ROOT, GOOGLE = sys.argv[1:3]
OUT = os.path.dirname(os.path.abspath(__file__))
TOUCH = ROOT + '/apps/web/public/templates/signage/corporate/commercial-touch/assets/'
PACKAGE = ROOT + '/apps/renderer/node_modules/@fontsource-variable/{0}/files/{0}-{1}.woff2'

# file written, source, axes: a range is kept, a single value is baked in
JOBS = [
    ('Manrope', TOUCH + 'Manrope.ttf', {'wght': (400, 800)}),
    ('Newsreader', TOUCH + 'Newsreader.ttf', {'wght': (400, 700), 'opsz': 72}),
    ('Syne', TOUCH + 'Syne.ttf', {'wght': (400, 800)}),
    ('SpaceMono', TOUCH + 'SpaceMono.ttf', {}),
    ('CormorantGaramond', GOOGLE + '/CormorantGaramond.ttf', {'wght': (500, 700)}),
    ('CormorantGaramond-Italic', PACKAGE.format('cormorant-garamond', 'latin-wght-italic'), {'wght': (500, 700)}),
    ('CormorantGaramond-Italic-ext', PACKAGE.format('cormorant-garamond', 'latin-ext-wght-italic'), {'wght': (500, 700)}),
    ('Fraunces', GOOGLE + '/Fraunces.ttf', {'wght': (400, 700), 'opsz': 96, 'SOFT': 0, 'WONK': 0}),
    ('Fraunces-Italic', PACKAGE.format('fraunces', 'latin-opsz-italic'), {'wght': (400, 700), 'opsz': 96}),
    ('Fraunces-Italic-ext', PACKAGE.format('fraunces', 'latin-ext-opsz-italic'), {'wght': (400, 700), 'opsz': 96}),
]
CHARACTERS = [
    *range(0x20, 0x7F), *range(0xA0, 0x180), 0x192, 0x218, 0x219, 0x21A, 0x21B, 0x2C6, 0x2C7, *range(0x2D8, 0x2DE),
    *range(0x1E80, 0x1E86), 0x1E9E, *range(0x1EA0, 0x1EFA), *range(0x2010, 0x2016),
    0x2018, 0x2019, 0x201A, 0x201C, 0x201D, 0x201E, 0x2020, 0x2021, 0x2022, 0x2026, 0x2030, 0x2032, 0x2033, 0x2039, 0x203A, 0x2044,
    0x20A9, 0x20AB, 0x20AC, 0x20B9, 0x20BD, 0x20BF, 0x2116, 0x2122, *range(0x2190, 0x2194), 0x2212, 0x2248, 0x2260, 0x2264, 0x2265, 0x25CA,
]

for name, source, axes in JOBS:
    font = TTFont(source)
    font.flavor = None
    if axes:
        font = instancer.instantiateVariableFont(font, axes)
    # Written and read once more: the subsetter trips over an instance that was never saved.
    saved = io.BytesIO()
    font.save(saved)
    saved.seek(0)
    font = TTFont(saved)
    if 'gvar' in font:
        for glyph in font.getGlyphOrder():
            font['gvar'].variations.setdefault(glyph, [])
    options = subset.Options()
    options.layout_features = ['kern', 'mark', 'mkmk', 'liga', 'calt', 'ccmp', 'locl', 'rvrn', 'lnum', 'pnum', 'tnum', 'case']
    options.name_IDs = [0, 1, 2, 3, 4, 5, 6, 13, 14]
    options.hinting = False
    options.notdef_outline = True
    cutter = subset.Subsetter(options)
    cutter.populate(unicodes=CHARACTERS)
    cutter.subset(font)
    font.flavor = 'woff2'
    target = os.path.join(OUT, name + '.woff2')
    font.save(target)
    print(name, os.path.getsize(target))
