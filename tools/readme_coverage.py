#!/usr/bin/env python3
"""Writes the coverage table of README.md and README.ru.md.

usage: readme_coverage.py [--catalog out] [--check]

The table sits between `<!-- coverage:start ... -->` and
`<!-- coverage:end -->` and is built from coverage/coverage.json (the
generator), definitions/handwritten/ and the catalog build in --catalog
(catalog.json of tools/catalog/build.py: the offline banks). If the Russian
README's source stamp matched README.md before, it is moved to the new
README.md, because the table is the only change and it is translated here.

--check writes nothing and exits 1 when a README differs from what it
would write. CI runs it after the catalog build; the zhc-bump workflow
writes the table into its pull request.
"""
import argparse
import difflib
import glob
import hashlib
import json
import os
import re
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
START = '<!-- coverage:start'
END = '<!-- coverage:end -->'
STAMP_RE = re.compile(r'^<!-- source: README\.md sha256:([0-9a-f]{12}) -->$', re.M)
NBSP = '\u00a0'


def sha12(text):
    return hashlib.sha256(text.encode('utf-8')).hexdigest()[:12]


def stats(coverage, catalog, handwritten):
    tiers = coverage['tiers']
    banks = [{'name': b['name'], 'definitions': b['definitions'], 'size': b['size']} for b in catalog['banks']]
    return {
        'zhc': coverage['zhc'],
        'total': coverage['total'],
        'full': tiers['A'] + tiers['B'] + tiers['C'],
        'template': tiers['C'],
        'partial': tiers['P'],
        'handwritten': handwritten,
        'banks': banks,
    }


def table(s, ru):
    sep = NBSP if ru else ' '

    def num(n):
        return re.sub(r'\B(?=(\d{3})+(?!\d))', sep, str(n))

    def pct(n):
        p = f'{100 * n / (s["total"] or 1):.1f}'
        return (p.replace('.', ',') if ru else p) + NBSP + '%'

    def kib(n):
        return f'{n / 1024:.0f}' + NBSP + ('КиБ' if ru else 'KiB')

    banks = s['banks']
    same = len({(b['definitions'], b['size']) for b in banks}) == 1
    if ru:
        rows = [
            (f'Каталог (zhc {s["zhc"]})', 'Определений'),
            ('Сгенерировано из zhc', num(s['total'])),
            ('Переведено полностью', f'{num(s["full"])} ({pct(s["full"])})'),
            ('Из них нужен код производителя в хабе', num(s['template'])),
            ('Переведено частично', num(s['partial'])),
            ('Написано вручную', num(s['handwritten'])),
        ]
        if same:
            rows.append((f'В офлайн-банке ({kib(banks[0]["size"])})', num(banks[0]['definitions'])))
        else:
            rows += [(f'В офлайн-банке `{b["name"]}` ({kib(b["size"])})', num(b['definitions'])) for b in banks]
    else:
        rows = [
            (f'Catalog (zhc {s["zhc"]})', 'Definitions'),
            ('Generated from zhc', num(s['total'])),
            ('Fully translated', f'{num(s["full"])} ({pct(s["full"])})'),
            ('Of these, needing vendor code in the hub', num(s['template'])),
            ('Partially translated', num(s['partial'])),
            ('Hand-written', num(s['handwritten'])),
        ]
        if same:
            rows.append((f'In the offline bank ({kib(banks[0]["size"])})', num(banks[0]['definitions'])))
        else:
            rows += [(f'In the offline bank `{b["name"]}` ({kib(b["size"])})', num(b['definitions'])) for b in banks]
    out = [f'| {rows[0][0]} | {rows[0][1]} |', '|---|---:|']
    out += [f'| {a} | {b} |' for a, b in rows[1:]]
    return '\n'.join(out)


def replace_block(text, body, name):
    a = text.find(START)
    b = text.find(END)
    if a < 0 or b < a:
        raise SystemExit(f'{name}: no {START} ... {END} block')
    head_end = text.index('\n', a) + 1
    return text[:head_end] + body + '\n' + text[b:]


def update(en, ru, s):
    """New (README.md, README.ru.md) texts; ru may be None."""
    new_en = replace_block(en, table(s, ru=False), 'README.md')
    if ru is None:
        return new_en, None
    new_ru = replace_block(ru, table(s, ru=True), 'README.ru.md')
    m = STAMP_RE.search(new_ru)
    if m and m.group(1) == sha12(en) and new_en != en:
        new_ru = new_ru[:m.start(1)] + sha12(new_en) + new_ru[m.end(1):]
    return new_en, new_ru


def main(argv):
    ap = argparse.ArgumentParser()
    ap.add_argument('--catalog', default=os.path.join(ROOT, 'out'), help='output directory of tools/catalog/build.py')
    ap.add_argument('--check', action='store_true', help='write nothing; exit 1 if a README is stale')
    args = ap.parse_args(argv)

    cat_path = os.path.join(args.catalog, 'catalog.json')
    if not os.path.exists(cat_path):
        raise SystemExit(f'{cat_path} not found: build the catalog first (python3 tools/catalog/build.py --out {args.catalog})')
    with open(os.path.join(ROOT, 'coverage', 'coverage.json'), encoding='utf-8') as f:
        coverage = json.load(f)
    with open(cat_path, encoding='utf-8') as f:
        catalog = json.load(f)
    handwritten = len(glob.glob(os.path.join(ROOT, 'definitions', 'handwritten', '**', '*.yaml'), recursive=True))
    s = stats(coverage, catalog, handwritten)

    paths = {'en': os.path.join(ROOT, 'README.md'), 'ru': os.path.join(ROOT, 'README.ru.md')}
    old = {k: (open(p, encoding='utf-8').read() if os.path.exists(p) else None) for k, p in paths.items()}
    new = dict(zip(('en', 'ru'), update(old['en'], old['ru'], s)))
    stale = [k for k in paths if old[k] != new[k]]
    if args.check:
        for k in stale:
            name = os.path.basename(paths[k])
            sys.stdout.writelines(difflib.unified_diff(old[k].splitlines(True), new[k].splitlines(True), name, name))
        if stale:
            print('README coverage table is stale: run python3 tools/catalog/build.py --out out && '
                  'python3 tools/readme_coverage.py --catalog out, then commit README.md and README.ru.md')
            return 1
        return 0
    for k in stale:
        with open(paths[k], 'w', encoding='utf-8') as f:
            f.write(new[k])
        print(f'wrote {os.path.basename(paths[k])}')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
