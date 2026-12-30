**English** | [Русский](README.ru.md)

# zigbee-rs-definitions

This is the device catalog of
[zigbee-rs-hub](https://github.com/faronov/zigbee-rs-hub). A device
definition tells the hub what a device can do: which readings it reports,
which settings it has and how to decode them. The catalog is the set of
all these definitions.

Most definitions are generated from
[zigbee-herdsman-converters](https://github.com/Koenkk/zigbee-herdsman-converters),
the device library of Zigbee2MQTT. Below we call it zhc. A few more are
written by hand. Every week a workflow builds the catalog, signs it and
publishes it. Your hub gets the new catalog by itself. You do not need to
reflash anything.

Many devices need no definition at all. Zigbee groups a device's
functions into standard building blocks called clusters. Devices that
only use standard clusters, such as most lights, plugs and temperature
sensors, work without a definition. The hub's generic support handles
them.

## Coverage

<!-- coverage:start (tools/readme_coverage.py writes this block) -->
| Catalog (zhc 26.144.0) | Definitions |
|---|---:|
| Generated from zhc | 4 786 |
| Fully translated | 3 276 (68.4 %) |
| Of these, needing vendor code in the hub | 925 |
| Partially translated | 1 510 |
| Hand-written | 16 |
| In the offline bank (255 KiB) | 2 499 |
<!-- coverage:end -->

- **Fully translated**: the generator converted everything zhc knows
  about the device.
- **Needing vendor code**: the definition uses a template, a piece of
  vendor-specific code in the hub firmware (Philips Hue, Aqara, Tuya). The
  hub uses such a definition only when its firmware has that code.
- **Partially translated**: zhc has custom code for some features, and the
  generator cannot convert it. The definition has everything else.
- **Offline bank**: the definitions that a hub in *full* mode keeps in its
  own flash, so they work without Internet. Only fully translated
  definitions go there, and only if released hub firmware has the vendor
  code they need. Every other definition is downloaded when a device that
  needs it joins.

The full report, with what the generator still misses, is in
[`coverage/COVERAGE.md`](coverage/COVERAGE.md).

## Is my device supported?

**If the device is already paired**, open it in the hub's web interface.
The hub's `support` field says how the device is handled:

| `support` | What the card shows | What it means |
|---|---|---|
| `definition` | the definition's vendor and model | The hub uses a definition: from the catalog, or your own. |
| `generic_complete` | **generic, complete** | No definition, and none is needed: generic support shows everything the device has. |
| `generic_partial` | **generic: missing …** | No definition, and generic support misses something, for example Tuya data or a vendor cluster. This device needs a definition. |

An **approx.** badge means the best definition needs vendor code that your
hub firmware does not have yet. The hub uses a simpler definition until
then. The Home Assistant integration lists `generic_partial` devices as a
repair issue. **Find definition** on the device page asks the catalog
again.

The **Catalog** tab of the web interface has a **Search** box. It looks
through the definitions your hub holds: the offline bank, downloaded
definitions and your own. A device it does not find may still be in the
full catalog.

**Before you buy or pair a device**, find its model name on the
[Zigbee2MQTT supported devices](https://www.zigbee2mqtt.io/supported-devices/)
page. Then open
[`coverage/coverage.json`](https://raw.githubusercontent.com/faronov/zigbee-rs-definitions/main/coverage/coverage.json),
a large file, and search it for that name in your browser. Each line is
one definition. `model` is the
Zigbee2MQTT model, `identifiers` are the model IDs the device reports, and
`tier` says how well it is translated:

| `tier` | Meaning |
|---|---|
| `A`, `B` | Fully translated. `A` uses standard clusters. `B` uses Tuya data points, the vendor's own messages. |
| `C` | Fully translated, but needs vendor code in the hub. |
| `P` | Partially translated. |

Hand-written definitions in [`definitions/handwritten/`](definitions/handwritten/)
replace the generated ones for the same device. Those in `zhc-gaps/` cover
devices that zhc does not know yet. They are written from Zigbee2MQTT
issues and removed once zhc adds the device.

## My device is missing or incomplete

**Ask for it.** Open a
[Device support issue](https://github.com/faronov/zigbee-rs-hub/issues/new?template=device-support.yml)
in zigbee-rs-hub. The form asks for what we need to know.

**Fix it in Zigbee2MQTT.** If zhc does not know your device either, add it
there. The next weekly build here picks it up, and Zigbee2MQTT users
benefit too.

**Write a definition yourself.** A definition is a short YAML file. Here
is a complete one, from
[`definitions/handwritten/innr-sp120.yaml`](definitions/handwritten/innr-sp120.yaml).
Generic support already handles this smart plug, but gets two things
wrong. The definition fixes only those:

```yaml
zdef: 1
id: innr/sp-120
revision: 1
vendor: Innr
model: SP 120
description: Smart plug with power metering
match:
  - {model: SP 120}              # the model ID the device reports
device:
  power: mains
generic:
  exclude: [power_on_behavior]   # this firmware has no power-on setting
  patch:                         # fixed divisors instead of the wrong ones it reports
    current: {div: 1000}         # mA
    voltage: {div: 1}            # V
    power: {div: 1}              # W
    energy: {div: 100}           # 0.01 kWh
```

1. Try it on your hub first. In the web interface, open the **Catalog**
   tab and find **Device definitions**. Pick your device and click
   **Scaffold**: you get a starter definition with everything the hub
   saw. Edit it, then click **Check**, **Preview** and
   **Upload as user definition**.
2. Save it in your copy of this repository as
   `definitions/handwritten/<vendor>-<model>.yaml`. Check it with `zdefc`,
   the hub's definition compiler. It needs a recent stable Rust:

   ```sh
   cargo install --locked --git https://github.com/faronov/zigbee-rs-hub zdefc
   zdefc check definitions/handwritten/innr-sp120.yaml
   ```

3. Open a pull request here. A hand-written definition replaces the
   generated one for the same device.

CI checks every definition and builds the whole catalog. The format, small
patches to generated definitions and a full local build are explained in
[Writing definitions](docs/writing-definitions.md). The format itself is
specified in the hub's
[device support spec](https://github.com/faronov/zigbee-rs-hub/blob/main/docs/device-support.md)
(section 6, with examples).

## How releases work

1. **Sunday.** A workflow updates zhc to its latest release, regenerates the
   definitions and opens a pull request. CI builds the catalog and runs
   checks: the offline banks still fit, no definition is too large, and no
   more than 5 fully translated definitions were lost. If everything passes,
   the pull request merges itself. Otherwise it waits for a person.
2. **Monday.** A workflow builds the catalog from `main`, signs it and
   publishes a [release](https://github.com/faronov/zigbee-rs-definitions/releases)
   named `catalog-YYYY.MM.DD`. If nothing changed, it publishes nothing.
   It also copies the release to a mirror on GitHub Pages,
   <https://faronov.github.io/zigbee-rs-definitions/latest/manifest.cose>.
3. **Your hub.** Hubs that can download over HTTPS check for a new catalog
   every day and install it, unless you turned automatic updates off. On
   other hubs, the web interface or the Home Assistant integration
   downloads it from the mirror and uploads it to the hub. Either way, the hub checks the signature against the key built
   into its firmware. A catalog signed with any other key is refused.

A hub keeps the catalog in one of two modes. In *full* mode it holds the
offline bank and downloads other definitions when needed. In *on demand*
mode it downloads only the definitions of your devices. Hubs with little
memory use on demand mode. Details are in the hub's
[device support spec](https://github.com/faronov/zigbee-rs-hub/blob/main/docs/device-support.md)
(section 9).

## More documentation

- [Writing definitions](docs/writing-definitions.md): hand-written
  definitions, patches to generated ones, local testing
- [Maintaining the catalog](docs/maintaining.md): local build, CI checks,
  the weekly update, releases and the signing key
- [Catalog formats](docs/catalog-format.md): banks, shards and the signed
  manifest
- [The generator](generator/README.md): how zhc definitions are translated
- [Coverage report](coverage/COVERAGE.md)

## License

MIT, see [LICENSE](LICENSE). The generated definitions are derived from
zigbee-herdsman-converters, MIT, Copyright (c) 2018 Koen Kanters. Its
notice and the other attributions are in [NOTICE](NOTICE).
