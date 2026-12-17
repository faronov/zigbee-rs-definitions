# Writing definitions

A definition is one YAML file that describes one device: how the hub
recognises it, which entities it gets and how their values are decoded.
This page shows where definitions go in this repository and how to test
them. The format itself is specified in the hub's
[device support spec](https://github.com/faronov/zigbee-rs-hub/blob/main/docs/device-support.md):
the file structure in section 6, expressions in section 7, Tuya in
section 10 and Green Power in section 13.

There are two ways to change what the catalog says about a device:

- a **hand-written definition** in `definitions/handwritten/` replaces the
  generated definition completely;
- an **override** in `overrides/` patches a few fields of a generated
  definition and keeps the rest.

Never edit `definitions/generated/`. The generator rewrites it from zhc,
and CI fails when the committed files differ from its output.

## Hand-written definitions

Put the file in `definitions/handwritten/`, for example
`definitions/handwritten/tuya-ts0601-th-sensor.yaml`. Any name and
subdirectory work; one definition per file. The files at the top level
are the examples of the hub spec and a good starting point.

`definitions/handwritten/zhc-gaps/` is for devices that zhc does not know
at all, written from Zigbee2MQTT issues and zhc pull requests where users
confirmed the data points. Each file names its source and has one
`{model, manufacturer}` match clause. The golden tests fail once zhc knows
the device; then the file is removed and the generated definition takes
over. Its [README](../definitions/handwritten/README.md) has the details.

A hand-written definition replaces the generated definition that has the
same `id`, the same `model` or a shared match key. Because it replaces
the whole definition, it must keep everything of the generated one that
the hub uses: all white labels (the same device sold under other names),
all manufacturer names and the Tuya flags. The catalog report
(`out/REPORT.md`, below) lists every replacement. The hub's selection
parity test, `crates/hub-devices/tests/zhc_parity.rs` in zigbee-rs-hub,
shows what a replacement loses.

Give a new definition `revision: 1` and increase the revision with every
change. The hub keeps the newest revision of each `id`.

## Overrides

An override is right when a generated definition is almost correct: a
wrong divisor, a reporting interval, an entity that should not be there.
`overrides/<any name>.yaml` patches the generated definition with the
same `id`:

- top-level maps are merged;
- `entities` are merged by `key`, and by `ep` when the key repeats;
- an entity with `drop: true` is removed;
- an entity with `replace: true` replaces the generated entity;
- a top-level `null` deletes a field.

Give the override its own `revision` and increase it with every change.
The published revision is the generated revision × 1000 plus the override
revision, so a new zhc release and a new override both move it forward.

```yaml
id: tuya/ts011f_plug_1
revision: 1
generic:
  patch:
    power: {report: [10, 300, 5]}
entities:
  - {key: child_lock, drop: true}
```

## Testing

On a hub: in the web interface, open the **Catalog** tab, then **Device
definitions**. Pick the device. **Scaffold** writes a starter definition
from what the hub saw of the device. **Check** compiles your text,
**Preview** shows which entities the device would get, and **Upload as
user definition** applies it. A user definition takes precedence over the
catalog. Delete it again once your change is in a catalog release.

On your computer, with `zdefc`, the hub's definition compiler. It needs a
recent stable Rust:

```sh
cargo install --locked --git https://github.com/faronov/zigbee-rs-hub zdefc
zdefc check definitions/handwritten/my-device.yaml    # compile, print size and hash
```

CI installs `zdefc` from the hub commit in the repository variable
`ZDEFC_GIT_REF`. Use the same commit, `--rev <commit>`, if your result
differs from CI's.

To see the effect on the whole catalog, build it as CI does.
[Maintaining the catalog](maintaining.md) lists the tools.

```sh
pip install -r tools/requirements.txt
tools/fetch-hub-schema.sh && python3 tools/validate.py   # the hub's JSON Schema
python3 tools/catalog/build.py --out out                 # out/REPORT.md: replacements, banks
python3 tools/readme_coverage.py --catalog out           # the table in README.md and README.ru.md
```

Commit the README files when the last command changes them: CI checks
that the coverage table matches the catalog.

## Pull requests

CI validates every definition against the hub's schema, compiles the
catalog and compares it with the catalog of `main`. It fails when a bank
no longer fits, when a definition becomes too large, or when more than 5
fully translated definitions are lost. The job summary shows the catalog
report.
