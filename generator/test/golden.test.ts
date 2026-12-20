// Golden tests: the generator output for a sample of zhc definitions must
// equal the reviewed YAML in generator/test/golden/ (spec 18.1).
//
// Update after a deliberate change: npm run golden:update, review the diff.
import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {test} from 'node:test';
import {ACCESS, exposeMeta} from '../src/ha';
import {generate, header} from '../src/main';
import {identifiersOf} from '../src/translate';
import {toYaml} from '../src/yaml';

const ROOT = path.resolve(__dirname, '..', '..');
const GOLDEN = path.join(ROOT, 'generator', 'test', 'golden');
export const SAMPLE: Record<string, string> = {
    // tier A: m.numeric / m.binary settings on standard clusters
    EFEKTA_CO2_Smart_Monitor: 'A',
    // tier A: extends that configure nothing (m.co2 and m.battery reporting
    // off): `x-configure: []`, no generic binds or reporting
    EFEKTA_eAir_Monitor: 'A',
    // tier A: generic tier with fixed divisors (spec example innr-sp120.yaml)
    'SP 120': 'A',
    // tier A: Philips motion sensor, manufacturer-specific attributes
    '9290012607': 'A',
    // tier C: Aqara contact sensor (Lumi template family)
    'MCCGQ01LM': 'C',
    // tier B: Tuya TRV, climate parts, schedule codec (spec example tuya-ts0601-trv-me167.yaml)
    TS0601_thermostat_3: 'B',
    // tier B: Tuya T/H sensor (spec example tuya-ts0601-th-sensor.yaml)
    TS0601_temperature_humidity_sensor_2: 'B',
    // tier B: Tuya remote, commandTuyaAction events per endpoint
    TS0044: 'B',
    // tier B: Tuya 4-gang DP switch
    TS0601_switch_4_gang_1: 'B',
    // tier C: Hue light template
    '9290012573A': 'C',
    // tier C: Lumi template family
    WSDCGQ11LM: 'C',
    // tier C: Xiaomi motion sensor, fz.occupancy_with_timeout (occupancy reset 90 s after the last report)
    RTCGQ01LM: 'C',
    // tier A: Paulmann bulb, white labels selected by softwareBuildID
    '291.46': 'A',
    // partial: SONOFF motion sensor, white labels selected by type and endpoints
    'SNZB-03': 'P',
    // tier A: a fingerprint of a model ID alone, x-fingerprint (compared as it is, not case-insensitively like zigbeeModel)
    'C-RFZB-SM1': 'A',
    // partial: Tuya plug whose countdown needs a command-based number (v1 has none)
    TS011F_plug_1: 'P',
    // partial: IKEA remote (IKEA templates are not implemented yet)
    E1743: 'P',
};

// x-configure lists the ZCL attributes whose reporting zhc's configure asks
// for, only when the extends are all it does (zhc 26.144.0).
const X_CONFIGURE: Record<string, string[] | undefined> = {
    // m.co2 and m.battery with reporting off: configures nothing
    EFEKTA_eAir_Monitor: [],
    // own configure (temperature and humidity binds the generic layer stands for)
    'H1-E': undefined,
    // own configure (illuminance and voltage reporting, without which illuminance stays 0)
    '069502L': undefined,
    // own configure (an On/Off bind without reporting)
    S31ZB: undefined,
    // m.onOff on two endpoints the hub may classify as lights: by attribute, not entity key
    'NUE-AUWZO2': ['0006/0000'],
    // m.battery({voltageReporting: true}) without voltage exposed: by the reporting flags
    'SDC-4-1-00': ['0001/0020', '0001/0021'],
    'SDO-4-1-00': ['0001/0020', '0001/0021'],
};

const file = (model: string) => path.join(GOLDEN, `${model.replace(/[^A-Za-z0-9_.-]/g, '_')}.yaml`);

// One generation for both (zhc's definitions are prepared once per process).
test('golden definitions; x-configure only what zhc configures', async () => {
    const models = new Set([...Object.keys(SAMPLE), ...Object.keys(X_CONFIGURE)]);
    const {zhc, out} = await generate(ROOT, models);
    assert.strictEqual(out.length, models.size, 'every sample model exists in zhc');
    const update = process.env.GOLDEN_UPDATE === '1';
    for (const o of out.filter((o) => o.rec.model in X_CONFIGURE)) {
        assert.deepStrictEqual(o.doc['x-configure'], X_CONFIGURE[o.rec.model], `${o.rec.model}: x-configure`);
    }
    for (const o of out.filter((o) => o.rec.model in SAMPLE)) {
        const yaml = toYaml(o.doc, header(zhc.version));
        if (update) fs.writeFileSync(file(o.rec.model), yaml);
        const expected = fs.readFileSync(file(o.rec.model), 'utf8');
        assert.strictEqual(yaml, expected, `${o.rec.model}: output differs from ${path.relative(ROOT, file(o.rec.model))}`);
        assert.strictEqual(o.rec.tier, SAMPLE[o.rec.model], `${o.rec.model}: tier`);
    }
});

test('canonical YAML quoting is YAML 1.1 and 1.2 safe', () => {
    const y = toYaml({zdef: 1, id: 'a/b', revision: 1, vendor: 'on', model: '0123', match: [{model: '12:30'}], entities: [{key: 'k', platform: 'select', map: {0: 'off', 1: 'yes'}}]});
    assert.match(y, /vendor: "on"/);
    assert.match(y, /model: "0123"/);
    assert.match(y, /"12:30"/);
    assert.match(y, /0: "off", 1: "yes"/);
});

test('units the hub table gained in zigbee-rs-hub#319 are kept', () => {
    const sensor = (name: string, unit: string) => exposeMeta({type: 'numeric', name, property: name, unit, access: ACCESS.STATE});
    const ah = sensor('absolute_humidity', 'g/m³');
    assert.deepStrictEqual([ah.unit, ah.device_class, ah.state_class, ah.notes], ['g/m³', 'absolute_humidity', 'measurement', []]);
    for (const unit of ['L/h', 'mm/s', 'rpm']) assert.strictEqual(sensor('x', unit).unit, unit);
});

test('identifiers: white-label fingerprints and names as the hub compares them', () => {
    const d = {
        model: 'TS0201',
        zigbeeModel: ['TS0201', ' Remote switch\0\0\0', 'GAS  SENSOR     '],
        fingerprint: [{modelID: 'TS0201', manufacturerName: '_TZ3000_a'}],
        whiteLabel: [{vendor: 'Danfoss', model: '014G2480', fingerprint: [{manufacturerName: '_TZ3000_mxzo5rhf'}]}, {vendor: 'X', model: 'Y'}],
    };
    assert.deepStrictEqual(identifiersOf(d), ['TS0201', 'Remote switch', 'GAS  SENSOR', '_TZ3000_a', '_TZ3000_mxzo5rhf']);
});

// definitions/handwritten/zhc-gaps/: devices zhc has no definition for, written
// from Zigbee2MQTT issues and pull requests. When zhc gains one, the generated
// definition shares the match key and would be replaced: drop the file instead.
test('zhc-gaps definitions are for devices zhc does not know', async () => {
    const zhc = require(path.join(ROOT, 'node_modules', 'zigbee-herdsman-converters'));
    const dir = path.join(ROOT, 'definitions', 'handwritten', 'zhc-gaps');
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.yaml'));
    assert.ok(files.length > 0);
    for (const f of files) {
        const text = fs.readFileSync(path.join(dir, f), 'utf8');
        assert.match(text, /^source: (Koenkk\/[\w-]+)?#\d+$/m, `${f}: source names the Zigbee2MQTT issue or zhc pull request`);
        const m = /^match: \[\{model: (\S+), manufacturer: (\S+)\}\]$/m.exec(text);
        assert.ok(m, `${f}: one {model, manufacturer} match clause`);
        const device = {ieeeAddr: '0x00124b0000000001', modelID: m[1], manufacturerName: m[2], endpoints: [], getEndpoint: () => undefined};
        const found = await zhc.findByDevice(device);
        assert.strictEqual(found, undefined, `${f}: zhc now has ${found?.model}; remove the hand-written definition`);
    }
});
