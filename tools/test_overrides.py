"""Tests of the overrides as the catalog build merges them: python3 -m unittest tools/test_overrides.py"""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'catalog'))
import build  # noqa: E402

PLUG = 'tuya/ts011f_plug_1'


def merged_and_generated(did):
    merged = build.load_sources()[0][did]['doc']
    return merged, build.load_yaml(os.path.join(build.ROOT, 'definitions', 'generated', f'{did}.yaml'))


class Overrides(unittest.TestCase):
    def test_freshener_can_spray_without_a_generic_switch(self):
        merged, generated = merged_and_generated('efekta/efekta_air_freshener')
        spray, = [e for e in merged['entities'] if e['key'] == 'spray']
        self.assertEqual((spray['platform'], spray['ep']), ('button', 1))
        self.assertEqual(spray['press'], {'cmd': {'cluster': 6, 'id': 1}})
        self.assertEqual(merged['entities'], generated['entities'] + [spray])
        self.assertGreater(merged['revision'], generated['revision'])

    def test_efekta_eair_monitor_has_its_fast_mode(self):
        merged, generated = merged_and_generated('efekta/efekta_eair_monitor')
        mode = next(e for e in generated['entities'] if e['key'] == 'power_mode')
        # Once zhc has the mode, the override goes.
        self.assertEqual(mode['map'], {5: 'Normal', 10: 'Slow'})
        entities = [{**e, 'map': {1: 'Fast', **e['map']}} if e is mode else e for e in generated['entities']]
        self.assertEqual(merged, {**generated, 'revision': generated['revision'] * 1000 + 1, 'entities': entities})

    def test_ts011f_switch_off_reason_is_added_for_the_known_firmware_only(self):
        merged, generated = merged_and_generated(PLUG)
        reason = merged['entities'][-1]
        self.assertEqual(merged, {**generated, 'revision': merged['revision'], 'entities': generated['entities'] + [reason]})
        self.assertGreater(merged['revision'], generated['revision'] * 1000)
        self.assertEqual((reason['key'], reason['category'], reason['enabled']), ('switch_off_reason', 'diagnostic', False))
        self.assertEqual(reason['zcl'], {'cluster': 0xE001, 'attr': 0xD001, 'type': 'map32'})
        # Seen in application version 78 (1.0.14) of this name only.
        self.assertEqual(reason['present_if'], 'fp.manufacturer == "_TZ3000_w0qqde0g" && fp.app_version == 78')
        # 0 comes right after the reason: the state stays.
        self.assertTrue(reason['from'].startswith('x == 0 ? state.switch_off_reason ?? "none" : '))


if __name__ == '__main__':
    unittest.main()
