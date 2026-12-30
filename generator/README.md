# herdsman-gen

Translates the definitions of
[zigbee-herdsman-converters](https://github.com/Koenkk/zigbee-herdsman-converters)
(zhc, MIT) into zdef definitions in canonical YAML (hub spec
`docs/device-support.md`, sections 6, 17; decisions D12, D13, D18, D22), with a
coverage record per definition.

```sh
npm ci
npm run generate          # -> definitions/generated/, coverage/COVERAGE.md, coverage/coverage.json (~10 s)
npm test                  # golden tests (generator/test/golden/)
npm run golden:update     # after a deliberate change; review the diff
```

The zhc version is pinned exactly in `package.json` (`zigbee-herdsman-converters`).
The `zhc-bump` workflow moves it to the latest release every week
([docs/maintaining.md](../docs/maintaining.md)). By hand: change the version, `npm install`, `npm run generate`,
`npm run golden:update` (the samples name the zhc version), review the diff of
`definitions/generated/`, `coverage/` and `generator/test/golden/`, commit.
The coverage table of the top-level README is written by
`tools/readme_coverage.py` after a catalog build.
CI fails if the committed output does not match the pinned version.

## Where it lives, and why

In this repository, not in the hub: the generator's input (a pinned zhc
release), its output (the definitions) and the CI that publishes the catalog
change together, and the definitions repository must build a catalog without
checking out the hub. This is also where spec 17.2 places it. The hub keeps
the measuring tools (`tools/herdsman-coverage/`) that produced the spec's
numbers.

## How it works

1. **Instrumented load** (`src/zhc.ts`). Before zhc's device files load, every
   exported function of its libraries (`modernExtend`, `tuya`, `philips`,
   `lumi`, ...) is wrapped. The wrapper records which call built a returned
   object (extend, converter, Tuya value converter) with its arguments and a
   lazily formatted stack. Exported converters are indexed by identity.
   Source locations come from zhc's `.js.map` files (call sites from stacks,
   inline functions through the inspector's `[[FunctionLocation]]`).
2. **Translation** (`src/translate.ts`), per definition:
   - identity: `zigbeeModel` / `fingerprint` → `match` (fingerprints grouped by
     model; endpoints, versions, power source, manufacturer code kept; a
     fingerprint without a model ID gets the model IDs zhc indexes the
     definition by; a fingerprint model ID that is the only candidate in
     zhc's index of a definition with a `zigbeeModel` also matches alone,
     as `findDefinition` returns such a candidate unchecked);
     `whiteLabel` → `white_label`, selected like zhc by its fingerprints'
     manufacturer names, model IDs, software build IDs, logical type,
     hardware versions and endpoints (names missing from `match` are added,
     spec 8.4, under the model IDs zhc finds the definition by whatever the
     manufacturer; a name it can never see there is dropped);
   - extends: the outermost recorded call with a translator wins; an inner
     call is used only if the outer wrapper added nothing of its own;
   - named fz/tz converters: generic-tier semantics (`src/named.ts`), data
     (Tuya/Philips attributes), or a vendor template feature;
   - `configure` functions are replayed against a recording mock device; binds
     and reporting the generic tier does anyway are dropped, the rest becomes
     `configure:` ops; Tuya magic packet and dataQuery become `tuya:` flags;
   - `meta`: battery curves, `tuyaSendCommand`, `coverInverted`, ...;
   - Tuya DP tables (`src/tuya.ts`): value converters by name, by their
     recorded factory call (`valueConverterBasic.lookup(...)`, `divideBy(n)`,
     ...), or by probing a named lookup with the expose's labels; DP types as
     zhc's `tz.datapoints` picks them (from what `to()` returns).
   - **exposes are the accounting unit**: every zhc expose must be claimed by a
     translated item (an entity, a generic-tier converter of its cluster, or a
     template). Unclaimed exposes and untranslated items make the definition
     partial: it is emitted without them and with `x-partial: true` (spec 17.2),
     served on demand only and never banked (D12).
   - an option of an extend that cannot be translated is left out alone where
     the others do not depend on it (`ctx.leaveOut`): `tuyaOnOff` without
     `inchingSwitch` or a countdown for some manufacturer names keeps its child
     lock, indicator, power-on and switch type settings. The coverage record
     names the option (`tuya.modernExtend.tuyaOnOff inchingSwitch`).
3. **Canonical YAML** (`src/yaml.ts`, D22): fixed key orders, hex IDs, one flow
   vs. block rule, quoting that reads the same in YAML 1.1 and 1.2. The
   revision of a definition increases only when its content changes (the
   previous file is the state); `source:` carries no zhc version or line, so a
   zhc bump does not churn unchanged definitions.

Tiers in the coverage report are what the generator *achieved*: A fully
translated with generic semantics, B fully translated with Tuya, C fully
translated but needing a vendor template in the hub, P partial.

## Vendor templates (C tier, D13)

| Template | Covers | Parameters |
|---|---|---|
| `hue_light` | `philips.m.light`: Hue effects (0xFC03), Hue power-on behaviour, gradient, Philips2 native control | `color` modes, `color_temp` range, `gradient`, `gradient_effects`, `hue_effects` |
| `lumi` | the zhc Lumi helpers a definition uses (`lumi.modernExtend.*`, `lumi.fromZigbee.*`, `lumi.toZigbee.*`): manufacturer cluster 0xFCC0, `lumi_specific`/`lumi_basic` struct decoding, Lumi actions, OTA, power-outage helpers | `features`: helper name (snake case) → its literal zhc arguments; `keys`: the entity keys the template provides |
| `tuya` | the Tuya specifics zhc implements in named code: `tuya.fz.*`/`tuya.tz.*`, `tuya.modernExtend.*` beyond the declarative ones, legacy `tuya_*`/`moes_*` converters, named value converters without a data translation (`tuya.vc.<name>` with `{dp, key}`) | `features`, `keys` as for `lumi` |
| `tuya_metering_zero_debounce` | `tuya.fz.TS011F_electrical_measurement`: zero readings delayed 2 × min interval + 1 s, power 0 while off | — |

Lumi and Tuya are *families*: one template per family with the zhc helpers as
features, so the hub can port zhc's `lumi.ts`/`tuya.ts` helpers one by one and
the coverage report ranks them. Helpers with code arguments stay untranslated.
Ledvance and IKEA (next by the ranking) are not templated yet; the button
events of IKEA remotes need no template (`src/ikea.ts`, contract 11).

## Contract with the hub (what the generated definitions assume)

These are interpretations of the spec that the generated catalog relies on;
they should become explicit in the hub spec / `zdef-core`.

1. **Generic tier** (spec 5) implements the semantics of the zhc converters
   listed as `generic` in `src/named.ts` and of the generic `m.*` extends,
   including standard Identify effects on lights and client-cluster events.
   Definitions only patch it (`generic.patch`: `report`, `div`/`mul`,
   `enabled`, `precision`, `invert` for covers, `parts.color_temp.{min,max}` for
   lights) or exclude entities.
2. **IAS Zone**: zhc decides zone semantics, not the device's ZoneType, so
   alarm entities are explicit `zcl: {cluster: 0x0500, attr: 0x0002, type:
   map16}` bindings with `from: "bit(x, n)"`. The hub must feed the ZoneStatus
   of a Zone Status Change Notification (command 0x00) into such bindings like
   an attribute report.
3. **Tuya DP types**: a binding's type is the type zhc *sends*. For decoding,
   the numeric types (`value`, `enum`, `bitmap`, `bool`) should match each
   other leniently, because zhc's converters do not distinguish them (e.g.
   a `lookup` with plain numbers is written as `value`, but the device may
   report `enum`).
4. **`present_if` over `fp.manufacturer`** (new fingerprint field): zhc flags
   given as functions of the manufacturer name (`tuyaOnOff({childLock: (m)
   => ...})`) become `present_if: 'lookup(fp.manufacturer, {...}, false)'`
   after probing the function with every manufacturer name zhc knows and the
   names in the function itself. The `tuya` template takes no conditions: a
   definition with a countdown for every device gives it the literal options
   (`tuya_on_off`) and lists the conditional ones as entities.
5. **Events from Tuya and vendor commands**: `triggers` with `tuya: [dp,
   type]` (event = expression over `payload`, the DP data bytes) and with
   `cmd` on manufacturer commands (e.g. 0x0006/0xFD `commandTuyaAction`).
6. **Battery**: `device.battery.curve` takes zhc's curve names
   (`3V_2100`, `3V_1500_2800`, `4LR6AA1_5v`, ...).
7. **Light brightness parts** are in the ZCL level range 0–254, as in zhc.
8. **Occupancy without its end** (`fz.occupancy_with_timeout`: the sensor
   reports occupied only, e.g. Xiaomi RTCGQ01LM/RTCGQ11LM): an explicit
   `occupancy` entity on 0x0406/0x0000 with `access: p` (from the reports
   only; old Xiaomi descriptors omit the cluster) and `reset_after: "90"`
   (zhc's default `occupancy_timeout`). zhc ignores a report of 0; the hub
   applies it (off at once).
9. **Lumi definitions without an `action` expose** exclude the generic
   `action` (`generic.exclude`): Xiaomi descriptors list On/Off, Level
   Control and Scenes as client clusters the devices send nothing from.
10. **Codecs** named by the generator: `tuya_schedule_day {day, transitions[,
   variant]}`, `tuya_schedule_week {variant: multi_dp|single_dp|trv602z|trv603wz,
   transitions, scale, min, max}`, `utf16be_hex`.

11. **IKEA remotes** (`src/ikea.ts`): a definition's `action` entity replaces
    the generic one, so it repeats the generic events of the clusters the
    definition handles, under their generic names, and adds zhc's names for
    the manufacturer commands (`arrow_left_click`, `1_initial_press`,
    `on_double`, ...). A command fires one event: where zhc renames a
    standard one (`brightness_up_click`, `volume_up`, ...), the generic name
    stays and the definition is partial. An arrow's release names no arrow;
    `last` (the entity's previous event) gives it. The `on` a STYRBAR sends
    while an arrow is held is dropped with `x-mute` on the command that opens
    the hold (zigbee-rs-hub#415; hubs before it skip the key and fire the
    `on`), and the scene it recalls then is no event: it has no button for one.
12. **Presses reported as an attribute** (`src/events.ts`): `attr` triggers
    (feature `trigger.attr`, zigbee-rs-hub#459) for `m.actionEnumLookup` and
    for a definition's own converter that maps one reported attribute to an
    action. Such a converter is code, so the generator asks it for the values
    of the attribute from every endpoint and writes the answers as a lookup.
    It is refused, and the definition stays partial without an `action`, when
    the code reads another attribute, keeps state, uses a timer or an option,
    gives more than the action, or when an action zhc lists has no source.
    The entity replaces the generic `action`, so commands the definition has
    no action for fire nothing. The hub takes a Zone Status Change
    Notification as a report of ZoneStatus (`SNZB-01-KF`). Helpers of the
    `lumi` template stay there: older hubs run them.
    A hub without the feature skips the whole definition, so a definition
    that also gives other entities, settings or endpoint names stays without
    these events for now (`lostWithout`; the note `events held back` in
    `coverage/coverage.json`).

Vocabulary used beyond the spec's examples: climate parts `preset`,
`fan_mode`, `target_temperature_high`; light parts `on_off`, `brightness`,
`color_temp`; cover parts `command` (map raw → `open`/`close`/`stop`),
`position`, `tilt`; fan parts `on_off`, `preset`, `percentage`; match fields
`logical_type`, `x-priority`, `x-fingerprint` (a fingerprint of a model ID
alone, compared case-sensitively); `device.battery.curve`; `tuya.query` list items
`{interval_s}`; entity field `invert` (covers).

## Popularity (D18)

`tools/popularity.py` (same method as the hub's
`tools/herdsman-coverage/popularity.py`) counts the GitHub issues of Zigbee2MQTT
and ZHA that mention a definition's identifiers. Adapter/coordinator
definitions (SLZB-06M, Sonoff dongles with router firmware, "Silabs series 2
router", ...: `ADAPTER_*` in `src/translate.ts`) are excluded from the ranking,
because Zigbee2MQTT's issue template asks every reporter for the adapter. A
name several definitions share counts for the one whose model it is (`TS0041`
is also the model ID of other Tuya buttons), and a model without a digit
counts unless it is an ordinary word (`ZBMINI-L`, not `Hive`). The
scores are committed in `popularity/popularity.json`; the release workflow can
refresh them (`refresh_popularity`).
