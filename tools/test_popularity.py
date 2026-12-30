"""Which definition an identifier in an issue counts for (tools/popularity.py)."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from popularity import unique_identifiers  # noqa: E402


def rec(did, model, *identifiers):
    return {'id': did, 'model': model, 'identifiers': [model, *identifiers]}


class UniqueIdentifiers(unittest.TestCase):
    def test_a_shared_name_is_the_definition_whose_model_it_is(self):
        owner = unique_identifiers([
            rec('tuya/ts0041', 'TS0041', '_TZ3000_tk3s5tyg'),
            rec('tuya/other', 'Other-1', 'TS0041', 'TS0601'),
            rec('tuya/sensor', 'Sensor-2', 'TS0601'),
        ])
        self.assertEqual(owner, {'ts0041': 'tuya/ts0041', '_tz3000_tk3s5tyg': 'tuya/ts0041',
                                 'other-1': 'tuya/other', 'sensor-2': 'tuya/sensor'})

    def test_a_model_of_two_definitions_is_of_neither(self):
        self.assertEqual(unique_identifiers([rec('a/x1', 'MS-01'), rec('b/x1', 'MS-01')]), {})

    def test_a_model_without_a_digit_counts_unless_it_is_a_word(self):
        owner = unique_identifiers([rec('sonoff/a', 'ZBMINI-L'), rec('sonoff/b', 'ZBCurtain', 'Remote-Control'),
                                    rec('phoscon/hive', 'Hive'), rec('x/c', 'Water Level-Meter')])
        self.assertEqual(owner, {'zbmini-l': 'sonoff/a', 'zbcurtain': 'sonoff/b'})


if __name__ == '__main__':
    unittest.main()
