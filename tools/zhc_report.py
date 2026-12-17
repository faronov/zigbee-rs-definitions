#!/usr/bin/env python3
"""Change report and CI gates for a definitions change (a zhc bump above all).

usage: zhc_report.py --base <base checkout> [--head .] [--base-out out-base] [--head-out out]
                     [--step NAME=OUTCOME ...] [--allow-coverage-drop] [--max-full-drop N]
                     [--report report.md] [--enforce]

Compares two checkouts of this repository (the base branch and the change):
generated definitions added / removed / changed, coverage tiers (A/B/C/P) and
the definitions moving between fully translated and partial. With the outputs
of tools/catalog/build.py for both (--base-out, --head-out) it also compares
bank membership, bank size and free space against the limits in catalog.yaml,
and the largest standalone definition against the 4 KiB bank block and the
local definition areas.

Gates (a failed gate makes --enforce exit 1; the report lists all of them):
  - every --step NAME=OUTCOME (GitHub step outcomes: golden tests, regeneration,
    schema, catalog build and the signing dry run) is "success";
  - banks fit: each bank within its size limit, and no definition of the base
    bank drops out for lack of room;
  - sizes: no bank-eligible definition newly larger than a bank block (zdefc
    leaves those out of the banks), none larger than the 4 MB local area;
  - coverage: the fully translated count drops by at most --max-full-drop
    (default 5) unless --allow-coverage-drop (the PR label of that name).
"""
import argparse
import glob
import json
import os
import sys

import cbor2
import yaml

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
BLOCK = 4096                # bank block, docs/catalog-format.md
FULL = ('A', 'B', 'C')
LIST_MAX = 60


def load_json(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def definitions(root):
    """Generated definition id -> body (without the comment header, which names the zhc version)."""
    out = {}
    base = os.path.join(root, 'definitions', 'generated')
    for p in glob.glob(os.path.join(base, '**', '*.yaml'), recursive=True):
        with open(p, encoding='utf-8') as f:
            body = ''.join(line for line in f if not line.startswith('#'))
        out[os.path.relpath(p, base)[:-len('.yaml')]] = body
    return out


def coverage(root):
    c = load_json(os.path.join(root, 'coverage', 'coverage.json'))
    return c['zhc'], {r['id']: r['tier'] for r in c['definitions']}


def catalog(out):
    """catalog.json and the standalone CBOR size of every definition (from the shards)."""
    if not out or not os.path.exists(os.path.join(out, 'catalog.json')):
        return None
    sizes = {}
    for p in sorted(glob.glob(os.path.join(out, 'shard-*.cbor'))):
        with open(p, 'rb') as f:
            for rec in cbor2.loads(f.read()):
                sizes[cbor2.loads(rec[2]).get(1)] = len(rec[2])
    return {'cat': load_json(os.path.join(out, 'catalog.json')), 'sizes': sizes}


def kib(n):
    return f'{n / 1024:.1f} KiB'


def delta(a, b):
    d = b - a
    return f'{d:+d}' if d else '0'


def id_list(title, ids):
    ids = sorted(ids)
    if not ids:
        return []
    shown = ', '.join(f'`{i}`' for i in ids[:LIST_MAX])
    more = f' … and {len(ids) - LIST_MAX} more' if len(ids) > LIST_MAX else ''
    return [f'<details><summary>{title} ({len(ids)})</summary>', '', shown + more, '', '</details>', '']


def main(argv):
    ap = argparse.ArgumentParser()
    ap.add_argument('--base', required=True, help='checkout of the base branch')
    ap.add_argument('--head', default=ROOT)
    ap.add_argument('--base-out', help='tools/catalog/build.py output of the base')
    ap.add_argument('--head-out', help='tools/catalog/build.py output of the head')
    ap.add_argument('--step', action='append', default=[], metavar='NAME=OUTCOME')
    ap.add_argument('--allow-coverage-drop', action='store_true')
    ap.add_argument('--max-full-drop', type=int, default=5)
    ap.add_argument('--report', help='write the Markdown report here (default: stdout)')
    ap.add_argument('--enforce', action='store_true', help='exit 1 if a gate fails')
    args = ap.parse_args(argv)

    base_v, base_t = coverage(args.base)
    head_v, head_t = coverage(args.head)
    head_recs = {r['id']: r for r in load_json(os.path.join(args.head, 'coverage', 'coverage.json'))['definitions']}
    cfg = yaml.safe_load(open(os.path.join(args.head, 'catalog.yaml'), encoding='utf-8'))
    local = cfg['local']
    gates = []          # (name, ok, detail)

    for s in args.step:
        name, _, outcome = s.rpartition('=')
        detail = {'success': 'passed', 'skipped': 'not run (an earlier step failed)', '': 'not run'}.get(outcome, outcome)
        gates.append((name, outcome == 'success', detail))

    # ---------------------------------------------------------------- definitions
    bd, hd = definitions(args.base), definitions(args.head)
    golden = []
    for p in sorted(glob.glob(os.path.join(args.head, 'generator', 'test', 'golden', '*.yaml'))):
        q = os.path.join(args.base, os.path.relpath(p, args.head))
        body = lambda f: ''.join(x for x in open(f, encoding='utf-8') if not x.startswith('#'))
        if not os.path.exists(q) or body(p) != body(q):
            golden.append(os.path.basename(p)[:-len('.yaml')])
    added = hd.keys() - bd.keys()
    removed = bd.keys() - hd.keys()
    changed = {i for i in hd.keys() & bd.keys() if hd[i] != bd[i]}

    # ---------------------------------------------------------------- tiers
    def tiers(t):
        c = {k: 0 for k in 'ABCP'}
        for v in t.values():
            c[v] = c.get(v, 0) + 1
        return c
    bt, ht = tiers(base_t), tiers(head_t)
    bfull, hfull = sum(bt[k] for k in FULL), sum(ht[k] for k in FULL)
    btot, htot = len(base_t), len(head_t)
    common = base_t.keys() & head_t.keys()
    to_full = {i for i in common if base_t[i] not in FULL and head_t[i] in FULL}
    to_partial = {i for i in common if base_t[i] in FULL and head_t[i] not in FULL}
    tier_moves = {i for i in common if base_t[i] != head_t[i]} - to_full - to_partial
    new_full = {i for i in head_t.keys() - base_t.keys() if head_t[i] in FULL}
    new_partial = {i for i in head_t.keys() - base_t.keys() if head_t[i] not in FULL}

    drop = bfull - hfull
    if drop > args.max_full_drop and not args.allow_coverage_drop:
        gates.append(('Coverage regression', False,
                      f'fully translated {bfull} → {hfull} (−{drop}) exceeds the threshold of {args.max_full_drop}; '
                      'label the PR `allow-coverage-drop` to accept'))
    else:
        note = ' (accepted: `allow-coverage-drop`)' if drop > args.max_full_drop else ''
        gates.append(('Coverage regression', True,
                      f'fully translated {bfull} → {hfull} ({delta(bfull, hfull)}), threshold −{args.max_full_drop}{note}'))

    # ---------------------------------------------------------------- catalog
    bc, hc = catalog(args.base_out), catalog(args.head_out)
    bank_lines, size_lines = [], []
    if hc is None:
        gates.append(('Banks fit', False, 'no catalog built'))
        gates.append(('Size limits', False, 'no catalog built'))
    else:
        bbanks = {b['name']: b for b in (bc['cat']['banks'] if bc else [])}
        fit_fail, block_fail = [], []
        bank_lines += ['| Bank | Definitions | Size | Limit | Free | No room | Larger than a block |',
                       '|---|---:|---:|---:|---:|---:|---:|']
        membership = []
        for b in hc['cat']['banks']:
            o = bbanks.get(b['name'])
            free = b['max_size'] - b['size']
            if o:
                ofree = o['max_size'] - o['size']
                bank_lines.append(
                    f'| {b["name"]} | {o["definitions"]} → {b["definitions"]} ({delta(o["definitions"], b["definitions"])}) | '
                    f'{kib(o["size"])} → {kib(b["size"])} | {kib(b["max_size"])} | {kib(ofree)} → {kib(free)} | '
                    f'{len(o["no_room"])} → {len(b["no_room"])} | {len(o["too_large"])} → {len(b["too_large"])} |')
            else:
                bank_lines.append(f'| {b["name"]} | {b["definitions"]} | {kib(b["size"])} | {kib(b["max_size"])} | '
                                  f'{kib(free)} | {len(b["no_room"])} | {len(b["too_large"])} |')
            if b['size'] > b['max_size']:
                fit_fail.append(f'{b["name"]} {kib(b["size"])} > {kib(b["max_size"])}')
            ob = set(o['included']) if o else set()
            pushed_out = ob & set(b['no_room'])
            if pushed_out:
                fit_fail.append(f'{b["name"]}: {len(pushed_out)} definitions of the base bank no longer fit')
            new_large = set(b['too_large']) - set(o['too_large'] if o else [])
            if new_large:
                block_fail.append(f'{b["name"]}: {", ".join(sorted(new_large)[:10])} larger than a {BLOCK} B block')
            inc = set(b['included'])
            if o:
                membership += id_list(f'{b["name"]}: joined', inc - ob) + id_list(f'{b["name"]}: left', ob - inc)
                if b['no_room']:
                    membership += id_list(f'{b["name"]}: eligible, no room', b['no_room'])
        bank_lines += [''] + membership
        gates.append(('Banks fit', not fit_fail, '; '.join(fit_fail) or ', '.join(
            f'{b["name"]} {kib(b["size"])} of {kib(b["max_size"])}' for b in hc['cat']['banks'])))

        hs = hc['sizes']
        hmax_id = max(hs, key=hs.get)
        if hs[hmax_id] > local['4m']:
            block_fail.append(f'`{hmax_id}` {hs[hmax_id]} B exceeds the 4 MB local area ({kib(local["4m"])})')
        over = {i for i, n in hs.items() if n > BLOCK}
        size_lines += ['| | Before | After |', '|---|---:|---:|']
        if bc:
            bs = bc['sizes']
            bmax_id = max(bs, key=bs.get)
            bover = {i for i, n in bs.items() if n > BLOCK}
            size_lines += [
                f'| Largest standalone definition | `{bmax_id}` {bs[bmax_id]} B | `{hmax_id}` {hs[hmax_id]} B |',
                f'| Standalone definitions over a {BLOCK} B block | {len(bover)} | {len(over)} |',
                f'| Standalone CBOR total | {kib(sum(bs.values()))} | {kib(sum(hs.values()))} |',
            ]
            grown = {i for i in over - bover if i in bs}
        else:
            size_lines += [f'| Largest standalone definition | | `{hmax_id}` {hs[hmax_id]} B |',
                           f'| Standalone definitions over a {BLOCK} B block | | {len(over)} |']
            bover, grown = set(), set()
        size_lines += ['',
                       f'Limits: bank block {BLOCK} B (a bank-eligible definition whose catalog form is larger stays '
                       f'shard-only), local definition areas 4 MB {kib(local["4m"])}, 8 MB {kib(local["8m"])}; '
                       f'the largest definition fits the 4 MB area {local["4m"] // max(hs[hmax_id], 1)}×.', '']
        size_lines += id_list(f'Grew past {BLOCK} B (shard-only or partial)', grown)
        size_lines += id_list(f'New definitions over {BLOCK} B', over - bover - grown - set(bc['sizes'] if bc else ()))
        gates.append(('Size limits', not block_fail, '; '.join(block_fail) or
                      f'largest `{hmax_id}` {hs[hmax_id]} B; no bank-eligible definition newly over a block'))

    # ---------------------------------------------------------------- report
    ok = all(g[1] for g in gates)
    L = [f'## zigbee-herdsman-converters {base_v} → {head_v}', '',
         f'**Gates: {"all passed" if ok else "FAILED"}**', '',
         '| Gate | Result | Detail |', '|---|---|---|']
    L += [f'| {n} | {"✅" if g else "❌"} | {d} |' for n, g, d in gates]
    L += ['', '### Definitions', '',
          f'- zhc definitions: {btot} → {htot} ({delta(btot, htot)})',
          f'- generated files: {len(added)} added, {len(removed)} removed, {len(changed)} changed '
          f'(content; the header of every file names the zhc version)', '']
    L += id_list('Added', added) + id_list('Removed', removed) + id_list('Changed', changed)
    if golden:
        L += [f'Golden samples whose output changed (review `generator/test/golden/`): '
              + ', '.join(f'`{g}`' for g in golden), '']
    L += ['### Coverage tiers', '', '| Tier | Before | After | Δ |', '|---|---:|---:|---:|']
    names = {'A': 'A generic declarative', 'B': 'B Tuya declarative', 'C': 'C vendor template', 'P': 'P partial'}
    for k in 'ABCP':
        L.append(f'| {names[k]} | {bt[k]} | {ht[k]} | {delta(bt[k], ht[k])} |')
    pct = lambda n, t: f'{100 * n / (t or 1):.1f} %'
    L += [f'| **Fully translated (A + B + C)** | **{bfull}** ({pct(bfull, btot)}) | **{hfull}** ({pct(hfull, htot)}) | '
          f'**{delta(bfull, hfull)}** |',
          f'| Total | {btot} | {htot} | {delta(btot, htot)} |', '']
    if to_partial:
        L += [f'<details><summary>Became partial ({len(to_partial)})</summary>', '',
              '| Definition | Untranslated (zhc) |', '|---|---|']
        for i in sorted(to_partial)[:LIST_MAX]:
            r = head_recs.get(i, {})
            why = [f'{u["item"]}' + (f' ({u["loc"]})' if u.get('loc') else '') for u in r.get('untranslated', [])]
            why += [f'expose `{d}` dropped' for d in r.get('dropped', [])]
            L.append(f'| `{i}` | {"; ".join(why[:4]).replace("|", "/") or "?"} |')
        L += ['', '</details>', '']
    L += (id_list('Became fully translated', to_full)
          + id_list('Changed tier (still fully translated)', tier_moves)
          + id_list('New, fully translated', new_full) + id_list('New, partial', new_partial))
    if hc is not None:
        L += ['### Banks', ''] + bank_lines + ['### Sizes', ''] + size_lines
    text = '\n'.join(L).rstrip() + '\n'
    if args.report:
        with open(args.report, 'w', encoding='utf-8') as f:
            f.write(text)
    else:
        sys.stdout.write(text)
    if args.enforce and not ok:
        sys.stderr.write('gates failed: ' + '; '.join(f'{n}: {d}' for n, g, d in gates if not g) + '\n')
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
