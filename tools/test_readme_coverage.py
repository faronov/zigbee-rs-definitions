"""Tests of tools/readme_coverage.py: python3 -m unittest tools/test_readme_coverage.py"""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import readme_coverage as rc  # noqa: E402

COVERAGE = {'zhc': '1.2.3', 'total': 4774, 'tiers': {'A': 1900, 'B': 430, 'C': 925, 'P': 1519}}


def catalog(*banks):
    return {'banks': [{'name': n, 'definitions': d, 'size': s} for n, d, s in banks]}


def readme(body='old'):
    return f'intro\n<!-- coverage:start (x) -->\n{body}\n<!-- coverage:end -->\noutro\n'


def ru_readme(en):
    return f'[English](README.md) | **Русский**\n<!-- source: README.md sha256:{rc.sha12(en)} -->\n' + readme()


class ReadmeCoverage(unittest.TestCase):
    def setUp(self):
        self.s = rc.stats(COVERAGE, catalog(('bank-4m.zdb', 2337, 227298), ('bank-8m.zdb', 2337, 227298)), 12)

    def test_table_between_markers_only(self):
        en, _ = rc.update(readme(), None, self.s)
        self.assertTrue(en.startswith('intro\n<!-- coverage:start (x) -->\n| Catalog (zhc 1.2.3) | Definitions |\n'))
        self.assertTrue(en.endswith('\n<!-- coverage:end -->\noutro\n'))
        self.assertIn('| Fully translated | 3 255 (68.2\u00a0%) |', en)
        self.assertIn('| In the offline bank (222\u00a0KiB) | 2 337 |', en)
        self.assertEqual(rc.update(en, None, self.s)[0], en)

    def test_russian_numbers_and_one_row_per_bank_when_they_differ(self):
        s = rc.stats(COVERAGE, catalog(('bank-4m.zdb', 2337, 227298), ('bank-8m.zdb', 2900, 400000)), 12)
        en, ru = rc.update(readme(), ru_readme(readme()), s)
        self.assertIn('| Переведено полностью | 3\u00a0255 (68,2\u00a0%) |', ru)
        self.assertIn('| In the offline bank `bank-8m.zdb` (391\u00a0KiB) | 2 900 |', en)
        self.assertIn('| В офлайн-банке `bank-4m.zdb` (222\u00a0КиБ) | 2\u00a0337 |', ru)

    def test_stamp_follows_only_a_current_translation(self):
        old = readme()
        en, ru = rc.update(old, ru_readme(old), self.s)
        self.assertIn(f'sha256:{rc.sha12(en)} -->', ru)
        stale = ru_readme('an older README.md')
        _, ru = rc.update(old, stale, self.s)
        self.assertIn(f'sha256:{rc.sha12("an older README.md")} -->', ru)

    def test_missing_markers(self):
        with self.assertRaises(SystemExit):
            rc.update('no table here\n', None, self.s)


if __name__ == '__main__':
    unittest.main()
