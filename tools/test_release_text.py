import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import release_text  # noqa: E402


class ReleaseTextTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.git('init', '-q')

    def git(self, *args):
        env = {**os.environ, **{f'GIT_{r}_{k}': v for r in ('AUTHOR', 'COMMITTER') for k, v in (('NAME', 't'), ('EMAIL', 't@example.com'))}}
        subprocess.run(['git', *args], cwd=self.root, env=env, check=True, capture_output=True)

    def write(self, path, text):
        p = self.root / path
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text)

    def commit(self):
        self.git('add', '-A')
        self.git('commit', '-qm', 'x')

    def test_only_what_is_new_since_the_release_before(self):
        d = 'zdef: 1\n# Source: x.ts:{}\nid: {}\nrevision: {}\nvendor: Acme\nmodel: {}\n'
        self.write('definitions/generated/acme/a.yaml', d.format(1, 'acme/a', 1, 'A'))
        self.write('definitions/generated/acme/b.yaml', d.format(2, 'acme/b', 1, 'B'))
        self.write('definitions/generated/acme/m.yaml', d.format(3, 'acme/m', 1, 'M'))
        self.write('changes.d/old.md', '- Old text\n')
        self.commit()
        self.git('tag', 'catalog-1')
        self.write('definitions/generated/acme/a.yaml', d.format(9, 'acme/a', 2, 'A'))   # changed
        self.write('definitions/generated/acme/b.yaml', d.format(9, 'acme/b', 1, 'B'))   # only zhc's line number
        (self.root / 'definitions/generated/acme/m.yaml').unlink()                       # moved
        self.write('definitions/handwritten/acme-m.yaml', d.format(3, 'acme/m', 1, 'M'))
        self.write('definitions/generated/acme/c.yaml', d.format(4, 'acme/c', 1, '"C 1"'))
        self.write('changes.d/new.md', '- New text\n')
        self.write('changes.d/README.md', 'How it works\n')
        self.commit()
        self.assertEqual(release_text.changes('catalog-1', self.root), (['- New text'], ['Acme C 1'], 1))

    def test_the_text(self):
        t = release_text.text(['- A line', '**Check your automations.**'], [f'Acme {i}' for i in range(10)], 1, 4794, '26.1.0')
        self.assertEqual(t, (
            "**Check your automations.**\n\n## What's new\n\n- A line\n"
            '- New devices: Acme 0, Acme 1, Acme 2, Acme 3, Acme 4, Acme 5, Acme 6, Acme 7 and 2 more\n- 1 device updated\n\n'
            '4794 devices, from zigbee-herdsman-converters 26.1.0. Your hub gets this catalog by itself.\n'))
        self.assertTrue(release_text.text([], [], 0, 1, '1', unsigned=True).startswith('**Unsigned'))


if __name__ == '__main__':
    unittest.main()
