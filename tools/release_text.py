#!/usr/bin/env python3
"""The text of a catalog release: what changed for users, in half a minute.

It takes the files in changes.d/ that are new or changed since the release
before, the devices that were added, the number of changed ones and of all.
Statistics are in REPORT.md (an asset, and the run's summary).

    tools/release_text.py --previous catalog-2026.12.30 --catalog out/catalog.json --zhc 26.144.0 [--unsigned]
"""

import argparse
import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parent.parent
NAMED = 8          # devices named; more are only counted
WORDS_MAX = 150


def git(*args, root=ROOT):
    return subprocess.run(['git', *args], cwd=root, check=True, capture_output=True, text=True).stdout


def fields(text):
    """id, vendor and model of a definition file."""
    return {k: m[1].strip().strip('"') for k in ('id', 'vendor', 'model') if (m := re.search(rf'^{k}: *(.+)$', text, re.M))}


def changes(previous, root=ROOT):
    """(texts from changes.d/, names of new devices, number of changed ones) since the tag `previous`."""
    span = [previous, 'HEAD', '--']
    texts = [(root / f).read_text(encoding='utf-8').strip()
             for f in git('diff', '--name-only', '--diff-filter=AM', *span, 'changes.d', root=root).split()
             if f.endswith('.md') and not f.endswith('README.md')]
    # A definition that moved (generated <-> handwritten) is not a new device.
    before = subprocess.run(['git', 'grep', '-h', '^id: ', previous, '--', 'definitions'], cwd=root,
                            capture_output=True, text=True).stdout
    known = {line[4:].strip() for line in before.splitlines()}
    new = {}
    for f in git('diff', '--name-only', '--diff-filter=AR', *span, 'definitions', root=root).splitlines():
        if f.endswith('.yaml'):
            d = fields((root / f).read_text(encoding='utf-8'))
            if d.get('id') and d['id'] not in known:
                new[d['id']] = f"{d.get('vendor', '')} {d.get('model', d['id'])}".strip()
    # The generator raises `revision` when a definition changes; other lines name zhc's source line.
    changed = git('diff', '--name-only', '--diff-filter=M', '-G^revision:', *span, 'definitions', root=root).splitlines()
    return texts, sorted(new.values(), key=str.lower), len(changed)


def text(texts, new, changed, total, zhc, unsigned=False):
    out = []
    if unsigned:
        out.append('**Unsigned pre-release:** hubs do not install it.')
    lines = [t for t in texts if t.startswith('- ')]
    if new:
        more = f' and {len(new) - NAMED} more' if len(new) > NAMED else ''
        lines.append('- New devices: ' + ', '.join(new[:NAMED]) + more)
    if changed:
        lines.append(f'- {changed} device{"s" if changed != 1 else ""} updated')
    out += [t for t in texts if not t.startswith('- ')]
    if lines:
        out.append("## What's new\n\n" + '\n'.join(lines))
    out.append(f'{total} devices, from zigbee-herdsman-converters {zhc}. Your hub gets this catalog by itself.')
    return '\n\n'.join(out) + '\n'


def words(t):
    """Words of the running text; tables (new names of actions) may be longer."""
    t = '\n'.join(line for line in t.splitlines() if not line.startswith('|'))
    return sum(1 for w in re.sub(r'\]\([^)\s]+\)', ']', t).split() if re.search(r'\w', w))


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('--previous', required=True, help='tag of the release before')
    p.add_argument('--catalog', required=True)
    p.add_argument('--zhc', required=True, help='version of zigbee-herdsman-converters')
    p.add_argument('--unsigned', action='store_true')
    a = p.parse_args()
    total = json.loads(Path(a.catalog).read_text(encoding='utf-8'))['definitions']
    t = text(*changes(a.previous), total, a.zhc, a.unsigned)
    if words(t) > WORDS_MAX:
        print(f'::warning::the release text has {words(t)} words: shorten the files in changes.d/', file=sys.stderr)
    sys.stdout.write(t)


if __name__ == '__main__':
    main()
