# Hand-written definitions

Canonical YAML (D22), validated and compiled like the generated ones. A
hand-written definition replaces the generated definition with the same `id`,
the same `model` or a shared match key (tools/catalog/build.py lists the
replacements in the catalog report), so it must keep everything the generated
one has that the hub uses (white labels, Tuya flags); the selection parity
test of faronov/zigbee-rs-hub (`crates/hub-devices/tests/zhc_parity.rs`) shows
what is lost.

The files here are the examples of faronov/zigbee-rs-hub
`docs/device-support.md` (`definitions/examples/`; the self-description
fragment is not a catalog definition and is not included).
`tuya-ts0601-th-sensor.yaml` differs from its spec example: it carries all
seven herdsman white labels and `magic_packet`.
`gp-letv-keypad.yaml` is not an example of that document; it was written from the
README of its firmware, faronov/letv-remote-gp.

`zhc-gaps/` holds definitions of devices zhc has no definition for (not in its
release nor in its master branch), written from Zigbee2MQTT issues and
zigbee-herdsman-converters pull requests where users confirmed the
datapoints, and translated as herdsman-gen translates zhc. Each file names its
source (`source: Koenkk/<repo>#<n>`) and has one `{model, manufacturer}` match
clause; the golden tests fail once zhc knows the device, and the file is then
removed so the generated definition takes over.
