# Maintaining the catalog

How the catalog is built, checked, released and signed. For adding or
fixing a device, see [Writing definitions](writing-definitions.md).

## Repository layout

| Path | What it holds |
|---|---|
| `definitions/generated/` | One YAML file per zhc definition, written by the [generator](../generator/README.md) from the zhc version pinned in `package.json`. Do not edit. |
| `definitions/handwritten/` | Hand-written definitions. Each replaces the generated definition for the same device. `zhc-gaps/` holds devices zhc does not know yet. |
| `overrides/` | Patches for generated definitions. |
| `coverage/` | What the generator translates: `COVERAGE.md` for people, `coverage.json` with one record per definition. |
| `popularity/popularity.json` | How often each device is mentioned in Zigbee2MQTT and ZHA issues. It decides which definitions go into the banks first. |
| `catalog.yaml` | Bank size limits and the vendor templates the released hub firmware implements. |
| `tools/catalog/` | `build.py` decides what goes into which bank. `test_catalog.py` signs a copy with a throwaway key and verifies it. |
| `keys/` | The public half of the catalog signing key. The hub firmware embeds the same key. |
| `schema/` | A provisional JSON Schema of the definition format. CI validates with the hub's schema instead. |
| `docs/catalog-format.md` | The [binary formats](catalog-format.md) of banks, shards and the manifest. |

## Build locally

You need Node 22, the version range zhc supports, Python 3.11 or newer
and Rust for `zdefc`.

```sh
npm ci && pip install -r tools/requirements.txt
cargo install --locked --git https://github.com/faronov/zigbee-rs-hub --rev <ZDEFC_GIT_REF> zdefc
npm test                                   # generator golden tests
npm run generate                           # definitions/generated/, coverage/
tools/fetch-hub-schema.sh && python3 tools/validate.py
python3 tools/catalog/build.py --out out   # plan -> zdefc catalog build; out/REPORT.md
python3 tools/catalog/test_catalog.py out  # sign a copy with a throwaway key, zdefc catalog verify
python3 tools/readme_coverage.py --catalog out   # the coverage table of README.md and README.ru.md
```

`ZDEFC_GIT_REF` is a repository variable: a zigbee-rs-hub commit. CI and
releases install `zdefc` and fetch the schema at that commit.
`ZDEFC=/path/to/zdefc` selects another compiler binary.
`build.py --assume-templates` shows how the banks would look if the hub
implemented every vendor template.
`ZDEF_TEMPLATE_CHECK=/path/to/template_check` (the hub's `cargo install --git
https://github.com/faronov/zigbee-rs-hub --rev <ref> --example template_check
hub-devices`) keeps the template definitions the hub refuses out of the banks.
Without it the banks take every template definition whose helpers
`catalog.yaml` lists. CI and releases install it at `ZDEFC_GIT_REF` when that
commit has it.

The repository `.npmrc` pins the public npm registry. `package-lock.json`
must resolve every package from `https://registry.npmjs.org/`, and CI
fails otherwise (`tools/check-lockfile.sh`). Behind a mirror, install with
`npm ci --registry=<mirror>`: it reads the lockfile without rewriting it.

## The coverage table in the README

`tools/readme_coverage.py` writes the table between the
`coverage:start` and `coverage:end` markers of `README.md` and
`README.ru.md`. It reads `coverage/coverage.json`, counts the hand-written
definitions and takes the bank numbers from a catalog build
(`out/catalog.json`). When the Russian README was up to date with the
English one, the script also moves its source stamp, because it
translates the table itself.

CI runs the script with `--check` after the catalog build and fails when
the table is stale. The weekly zhc update writes the table into its pull
request.

## CI

[`ci.yml`](../.github/workflows/ci.yml) runs on pushes, pull requests and
on demand:

1. the lockfile registry check and the generator golden tests;
2. regeneration from the pinned zhc: it fails if the committed
   `definitions/generated/` or `coverage/` differ from the output;
3. validation against the hub's JSON Schema;
4. an unsigned catalog build with `zdefc`, and an end-to-end test: a copy
   signed with a throwaway key must pass `zdefc catalog verify`;
5. the README coverage table check.

The catalog report is in the job summary. Pull requests and dispatched
runs also build the catalog of `main` and gate the change with
[`tools/zhc_report.py`](../tools/zhc_report.py):

- every bank stays within its limit, and no definition of a bank is
  pushed out for room;
- no bank-eligible definition becomes larger than a 4 KiB bank block, and
  none is larger than the 4 MB hubs' local definition area;
- at most 5 fully translated definitions are lost. More needs the pull
  request label `allow-coverage-drop`.

## The weekly zhc update

[`zhc-bump.yml`](../.github/workflows/zhc-bump.yml) runs on Sundays and on
demand. It moves `zigbee-herdsman-converters` to the latest npm release,
regenerates (`npm run golden:update`, `npm run generate`), builds the
catalog and updates the README coverage table. It then opens or updates
the pull request `zhc <old> → <new>` from the branch `zhc/bump`.

A pull request opened with `GITHUB_TOKEN` starts no `pull_request` runs,
so the workflow dispatches `ci.yml` on the branch. CI writes its report
into the pull request description: definitions added, removed and
changed, tiers, bank membership and free space, sizes, gates. When every
gate passes, CI squash-merges a scheduled bump, and Monday's release
publishes it. A failed gate leaves the pull request open.

Manual runs merge only with `automerge: true`. Commits that someone else
pushed to `zhc/bump` are kept and never merged automatically. The
workflow needs the repository setting *Allow GitHub Actions to create and
approve pull requests*.

To bump by hand: change the version in `package.json`, run `npm install`,
`npm run generate` and `npm run golden:update` (the golden samples name the
zhc version), rebuild the catalog and the README table, review the diff
and commit.

## Releases

[`release.yml`](../.github/workflows/release.yml) runs on Mondays and on
demand. It repeats CI's build, signs the result and publishes a GitHub
Release `catalog-YYYY.MM.DD[.n]` with `manifest.cbor`, `manifest.cose`,
`shard-00.cbor` … `shard-ff.cbor`, `bank-4m.zdb`, `bank-8m.zdb`,
`zdefc-web.zwb` (the compiler for the hub's web interface), `REPORT.md`
and `catalog.json`. That is about 263 assets; GitHub allows 1 000.

**The text of a release** is short and for users: new devices, how many
changed, and the files in [`changes.d/`](../changes.d/README.md) that are new
since the release before (`tools/release_text.py`). A pull request that
changes what users see, for example the names of actions, adds one line
there. The statistics are in `REPORT.md` and in the run's summary.

Nothing is published when the definitions (the content digest) and the
bank membership equal those of the latest release. Then the GitHub Pages
mirror is not redeployed either.

[`pages.yml`](../.github/workflows/pages.yml) mirrors the latest signed
release to <https://faronov.github.io/zigbee-rs-definitions/latest/>. The
hub's web interface and the Home Assistant integration download from the
mirror, because GitHub Pages allows cross-origin requests and release
downloads do not. Hubs that download by themselves use the mirror first
and `https://github.com/faronov/zigbee-rs-definitions/releases/latest/download/<asset>`
after it.

## Signing key

The release workflow signs the bank headers and the manifest with the
Ed25519 key in the repository secret **`ZDEF_SIGNING_KEY`**. The secret is
an unencrypted PKCS#8 PEM, as `openssl genpkey -algorithm ed25519` writes
it; `zdefc` also accepts the 64-hex-digit seed. The workflow then runs
`zdefc catalog verify` against
[`keys/zdef-catalog-ed25519.pub.pem`](../keys/zdef-catalog-ed25519.pub.pem),
the key the hub firmware embeds in slot 0. Slot 1 is reserved for a
rotation. A release signed with any other key fails. This repository
never creates or stores a private key.

Without the secret, releases are built and published as **unsigned
pre-releases**: no `manifest.cose`, and `releases/latest` keeps pointing
at the last signed catalog. The workflow says so.

Current key, created 2026-11-20: public key
`ff931767df347a7bccd14b69602d4eb7841ef8503f771248b717f4554f63c6a2`, key ID
`66f64ac1cbfc9e27`. The key ID is the first 8 bytes of the SHA-256 of the
raw public key, the COSE `kid`. Print both from either half of a key,
exactly as the hub expects them:

```sh
zdefc bank pubkey --key zdef-signing.pem                         # private key (PEM or hex seed)
zdefc bank pubkey --pubkey keys/zdef-catalog-ed25519.pub.pem     # public key (PEM or hex)
```

Creating a key, once, with OpenSSL 3 and a logged-in `gh`:

```sh
openssl genpkey -algorithm ed25519 -out zdef-signing.pem
gh secret set ZDEF_SIGNING_KEY -R faronov/zigbee-rs-definitions < zdef-signing.pem
openssl pkey -in zdef-signing.pem -pubout -out keys/zdef-catalog-ed25519.pub.pem
```

Keep `zdef-signing.pem` offline, or delete it: a lost key is replaced by
a rotation (spec 9.3). Never commit it.
