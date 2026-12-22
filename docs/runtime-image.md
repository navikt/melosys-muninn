# The runtime image

The deployed image is built from `build/Dockerfile.nais`, not from muninn's own
`Dockerfile`. Compose keeps building upstream's file. This page covers what the
NAV build changes, where its base images come from, and how the deploy decides
an image is fit to ship.

## Why Docker Hardened Images, and why Debian

The first image was `oven/bun:1-debian` plus `curl`, and it carried 15 Critical
and High findings in its OS packages. Chainguard's Bun image was the plan, but
NAV's registry proxy answers `403` for it, and Bun is not on NAV's Chainguard
list. Docker Hardened Images (DHI) Community publishes Bun for free under
Apache 2.0.

DHI offers Debian 13 and Alpine variants. Use Debian. Muninn's
`onnxruntime-node` ships a glibc addon that fails to load on Alpine's musl, and
the embedding model depends on it.

| Stage | Image | What it has |
|---|---|---|
| build | `dhi-bun:1.4.2-debian13.7-dev` | Shell, package manager, root. Runs `bun install` and bakes the model. |
| runtime | `dhi-bun:1.4.2-debian13.7` | Bun, CA certificates, coreutils, `openssl`, and the `debconf`/`dpkg-reconfigure` helpers. No shell, no apt, user 65532. |

Both come from the same DHI release, so the native modules installed in the
build stage load in the runtime stage.

## The mirror in GAR

CI has no `dhi.io` credential. The base images are copied into the team's GAR,
and `build/Dockerfile.nais` pins those copies by digest:

```
europe-north1-docker.pkg.dev/nais-management-233d/teammelosys/dhi-bun
```

`imagetools create` copies the multi-platform index by digest, so the mirrored
digest equals the upstream one. To move to a new DHI release:

1. Sign in to both registries on your workstation: `docker login dhi.io`, and
   GAR with an account that can write to it (`gcloud auth login`, then
   `gcloud auth configure-docker europe-north1-docker.pkg.dev`).
2. Resolve the new digests:

   ```sh
   docker buildx imagetools inspect dhi.io/bun:1 --format '{{.Manifest.Digest}}'
   docker buildx imagetools inspect dhi.io/bun:1-dev --format '{{.Manifest.Digest}}'
   ```

3. Mirror each digest under a tag that names the Bun and Debian versions, for
   example `1.4.2-debian13.7`:

   ```sh
   G=europe-north1-docker.pkg.dev/nais-management-233d/teammelosys/dhi-bun
   docker buildx imagetools create -t "$G:<bun>-debian<debian>"     dhi.io/bun:1@<runtime digest>
   docker buildx imagetools create -t "$G:<bun>-debian<debian>-dev" dhi.io/bun:1-dev@<build digest>
   ```

4. Update both `FROM` lines in the Dockerfile of the image you are moving and
   open a pull request. The deploy's scan decides whether the new base ships.
   `build/Dockerfile.nais` (muninn) and `build/Dockerfile.yggdrasil`
   (melosys-yggdrasil) pin the same mirror by their own digests, so a move
   targets one file and one exception list (`build/trivy-unntak.json` or
   `build/trivy-unntak-yggdrasil.json`); the other keeps its pins until it is
   moved on purpose. The yggdrasil image is described in
   [yggdrasil.md](yggdrasil.md).
5. If the new base carries the fix for every listed finding, empty that image's
   exception list and set `baseHarFiksene: true` for it in
   `scripts/deploy-trivy-unntak-vakt.test.ts`. If it fixes only some of them,
   remove only those entries and adjust the test's expected findings.

The mirror does not update itself. Until a digest updater and a daily rescan
exist (PR 2b in the mimir plan), a new CVE in a base package surfaces only on
the next deploy's scan.

## What the deploy checks before it deploys

The workflow builds and pushes once, pulls the pushed digest back, and runs
every check against that digest. The deploy uses the same reference.

| Check | Stops the deploy when |
|---|---|
| Upstream parity | The sha256 of upstream's `Dockerfile` or `scripts/docker-entrypoint.sh`, or its `scripts.start`, differs from `build/upstream-dockerfile-pin.txt`. |
| Bot set | `/app/bots` is absent, empty, or not exactly this repo's `bots/`, or a bot lacks a `CLAUDE.md` or a non-CLI connector. |
| Binaries | `sh`, `bash`, `curl`, `ffmpeg` or `claude` is on `PATH`. |
| Ownership | The image's own user (65532) can write any path under `/app`. |
| Embedding | The model does not return a 384-dimensional vector with no network, a read-only root filesystem and UID 1069. |
| Answer scanner | `/app/nais-skanner/build/svar-skanner.ts` does not load with no network, a read-only root filesystem and UID 1069, or does not pass clean text and a synthetic organisasjonsnummer, or does not refuse a synthetic fødselsnummer with a reason that leaves out its first six digits. |
| Fag wiki search | `scripts/wiki-sok-bildesjekk.sh`: with a read-only root filesystem, no network, UID 1069 and a tmpfs root seeded with synthetic pages, `/app/nais-skanner/build/wiki-sok.ts` does not list its two tools, does not refuse `../../../app/nais-entrypoint.ts` and `/app/nais-entrypoint.ts`, does not read a seeded page, or serves the root without `WIKI_MODEL_ROOTS`. When `bots/melosys/.mcp.json` names the server, it must also start through muninn's `connectToServer` with the shipped `command`, `args` and `env`; until then that part prints that it skipped. |
| Entrypoint | With no reachable database, the container exits with anything but 2, or without `build/nais-entrypoint.ts`'s own refusal line. |
| Trivy | Any Critical, any High with a fixed version, a scanner error, or a report with no OS detected. A fixable High whose (CVE, package) pair is listed in an unexpired entry of `build/trivy-unntak.json` is exempt, a Critical never; a malformed list stops the deploy. See [Accepted findings with a fix](#accepted-findings-with-a-fix). |

Trivy covers Debian packages and the npm tree under `node_modules`. It does not see inside the Bun binary or the prebuilt `.so` files that `onnxruntime-node` and `sharp` ship.

The vulnerability database is downloaded on every run; nothing caches it. A registry rate limit on the download fails the scan, and the deploy with it.

The parity pin is whole-file, so a comment-only upstream edit also stops the deploy. Read the upstream diff and mirror what matters. Then re-pin from the root of a muninn checkout at the `muninn_ref` you deploy, writing into this repo's `build/`:

```sh
DEPLOY_REPO=../muninn-nais   # this repo's checkout
printf 'sha256 Dockerfile %s\nsha256 scripts/docker-entrypoint.sh %s\nscripts.start %s\n' \
  "$(sha256sum Dockerfile | cut -d' ' -f1)" \
  "$(sha256sum scripts/docker-entrypoint.sh | cut -d' ' -f1)" \
  "$(jq -er .scripts.start package.json)" > "$DEPLOY_REPO/build/upstream-dockerfile-pin.txt"
```

On macOS, `sha256sum` is `/sbin/sha256sum`. A missing `scripts.start` makes `jq -er` fail, so check the command's exit status before committing.

## Findings the gate lets through

Trivy 0.74.0 reports two High findings in the DHI runtime with no fixed
version. Both are in Debian packages the runtime inherits:

| CVE | Package | Status |
|---|---|---|
| CVE-2026-54369 | `libacl1` 2.3.2-2+dhi1 | affected, no fix |
| CVE-2026-16742 | `libsystemd0` 257.13-1~deb13u1+dhi2 | affected, no fix |

Docker Scout also rates `CVE-2026-85091` in `zlib1g` 1:1.3.dfsg+really1.3.1-1+dhi3 as High, with no fix. Trivy rates it Medium, so the gate does not see it as High. Measured on the first DHI deploy, 2026-09-14.

Owner: `@navikt/teammelosys`. Next review: 2026-10-15.

The gate also lets through the fixable Highs listed in
`build/trivy-unntak.json` (openssl and libc6), until the entry's date; see
[Accepted findings with a fix](#accepted-findings-with-a-fix).

Docker Scout reported 0 High for the DHI base, most likely because it applies
DHI's VEX statements; exporting the VEX failed, so that is not verified per CVE. Trivy is the gate, so the report NAIS Console shows can differ from
the workflow's. Explain a difference per CVE, not in total.

## Accepted findings with a fix

A fixable High that re-pinning cannot clear, or cannot clear yet (one bridge
renewal, below), can be accepted for a limited time in
`build/trivy-unntak.json`. Only a fixable High can be accepted:
a Critical always blocks, even when its CVE and package are listed. Each entry
names one CVE, the exact packages it covers, an `until` date (UTC, inclusive)
and a reason. `build/trivy-vurdering.jq` applies the list in the scan step; it
exempts a High only when both its CVE and its package are listed in an
unexpired entry. Every other finding blocks as before.

- Add an entry only when no DHI image carries the fix yet and the package, or
  the code path the CVE is in, is not reachable at runtime; the reason says
  which. The evidence goes in the PR that adds it.
- `until` may be at most 60 days after the day the deploy runs. A longer date, a
  missing field or a file that does not parse stops the deploy.
- An expired entry exempts nothing, so the next deploy stops again. Renew it
  with fresh evidence, or re-pin. When a DHI image already carries the fix, an
  entry may be renewed once, as a bridge while the digest is moved; after that,
  re-pin.
- Remove the entry when you re-pin to a base that carries the fix.

The run log prints each exempted finding as `accepted until <date>: …`.

| CVE | Packages | Until | Evidence |
|---|---|---|---|
| CVE-2026-107494, CVE-2026-124709 | `openssl`, `libssl3t64`, `openssl-provider-legacy` 3.5.7 (fix 3.5.10) | 2027-02-17 | [melosys-muninn#30](https://github.com/navikt/melosys-muninn/pull/30), renewed in [#46](https://github.com/navikt/melosys-muninn/pull/46) |
| CVE-2026-136270 | `libc6` 2.41-12+deb13u4 (fix deb13u6). Needs an AT_SECURE program (for example setuid, setgid, file capabilities or an LSM exec transition); the image has no setuid, setgid or file-capability file and does not run as root | 2027-02-17 | [melosys-muninn#39](https://github.com/navikt/melosys-muninn/pull/39), renewed in [#46](https://github.com/navikt/melosys-muninn/pull/46) |

On 2026-12-19 the newest DHI base carried all three fixes: `dhi.io/bun:1`
(`sha256:6dcf2789b68265c1405124837b05987f3d7ad1fcdb3dc9ed03356cd3683a9ec9`,
bun 1.4.5) and `dhi.io/bun:1-dev`
(`sha256:34d7884b7e82015c92890a47205505debedac232d9dc51f9ce19fbcdada1ad89`)
have openssl 3.5.10 and libc6 deb13u6. The entries are a bridge until the
digests are moved ([The mirror in GAR](#the-mirror-in-gar)). From 2027-02-18
they exempt nothing, and every deploy on the old base stops, rollbacks included.

## Debugging a pod without a shell

`kubectl exec … -- sh` fails: the image has no shell. Run bun instead:

```sh
kubectl exec -n teammelosys deploy/melosys-muninn -c melosys-muninn -- \
  bun -e 'console.log(process.env.MUNINN_REF)'
```

A pod needing a different command sets `command:` in its spec, which replaces
the entrypoint. `nais/provision-job.yaml` does this with
`bun db/provision.ts`.

## The entrypoint

`build/nais-entrypoint.ts` replaces upstream's `scripts/docker-entrypoint.sh`
and keeps its order: adopt `DB_URL`, run `db/require-provisioned.ts`, run
`db/migrate.ts`, run `db/require-provisioned.ts` again, start the server. The
first check lets through a database behind the image; the second
passes only on a complete schema (`docs/db-setup.md`, "A muninn ref that adds a
table"). It passes a failing script's exit code
through, and imports `src/index.ts` in its own process, so bun stays PID 1 and
receives SIGTERM. Upstream's `exec "$@"` is not carried over.
