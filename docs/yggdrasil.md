# melosys-yggdrasil

The second app this repo deploys. [yggdrasil](https://github.com/RuneLind/yggdrasil)
indexes code into a symbol and call graph in Postgres and answers questions about
it over MCP. melosys-yggdrasil runs it in prod-gcp beside melosys-muninn, so the
melosys bot can ask who calls what in the public repos it indexes.

| Path | What it is |
|---|---|
| `nais/yggdrasil/app.yaml` + `vars.json` | The Application: one replica, `Recreate`, port 9130, its own Cloud SQL instance, no ingress, inbound only from melosys-muninn, egress only to `github.com`. |
| `build/Dockerfile.yggdrasil` | The image: the DHI Bun base with `git` and `rg` copied in, and the embedding model baked. yggdrasil itself has no Dockerfile. |
| `build/trivy-unntak-yggdrasil.json` | This image's Trivy exception list. Same format and rules as muninn's (`docs/runtime-image.md`, "Accepted findings with a fix"). |
| `.github/workflows/deploy-yggdrasil.yml` | Check out yggdrasil at a tag or full SHA → resolve it to a SHA → build and push → pull the digest → check → scan → deploy. |

The repo list (`YGGDRASIL_REPOS` in `app.yaml`) is empty until the public repos
are filled in; an empty list deploys a server with nothing indexed.

## The image

The build stage installs `git` and `ripgrep` with apt, runs `ldd` on `git`,
`git-core/git-remote-https` and `rg`, and copies each binary and every library
it needs that the runtime image does not already have into `/stage`, at the
directory `ldd` resolved it in. It also writes the dpkg entry of each package a
copied file comes from into `/stage/var/lib/dpkg/status.d/`. The runtime stage
copies `/stage` over the DHI runtime. Nothing in the Dockerfile names an
architecture directory, and the build log prints the `ldd` output and each
staged file.

Libraries the runtime already has (libc, libresolv, the dynamic loader
`ld-linux-x86-64.so.2`, `libgcc_s.so.1`, libssl, libcrypto, zlib, libzstd,
libpcre2, libgmp) are not copied, so the runtime's own packages and dpkg entries
stay as they are. `git-remote-https` therefore uses the runtime's OpenSSL.

At runtime the image sets `YGGDRASIL_MODEL_CACHE=/app/models` (where the build
put `Xenova/multilingual-e5-small`), `YGGDRASIL_OFFLINE_MODELS=1`, and
`HOME=/tmp`, because nais runs the container as UID 1069 with no passwd entry
and a read-only root filesystem with `/tmp` writable. The entrypoint is
yggdrasil's `scripts/nais-entrypoint.ts`: adopt `DB_URL`, migrate, check the
migration ledger, serve.

To move the base image, follow `docs/runtime-image.md`, "The mirror in GAR",
and edit only `build/Dockerfile.yggdrasil`.

## What the deploy checks

Ref and Vars run before the build; every other check runs on the pushed
digest.

| Check | Stops the deploy when |
|---|---|
| Ref | The input is not a tag in the yggdrasil repo or a full 40-character SHA, or the ref lacks `scripts/nais-entrypoint.ts`, `scripts/migrate.ts` or `db/migrations`. |
| Vars | A value in `nais/yggdrasil/vars.json` holds `REPLACE_ME` or is not a lowercase name. |
| Binaries | `sh`, `bash` or `curl` is on `PATH`. |
| Ownership | The image's own user (65532) can write any path under `/app`. |
| rg, model, git | With a read-only root, a tmpfs `/tmp` and UID 1069: `rg --version` fails; the model does not return a 384-dimensional vector with no network; or `git clone https://github.com/navikt/melosys-eessi.git` into `/tmp` and `git cat-file -t HEAD` there do not succeed. |
| Entrypoint | With no reachable database, the container exits with anything but 1, or without the entrypoint's line `migrate failed (exit 1); not starting the server`. |
| Trivy | Same gate as muninn's, against `build/trivy-unntak-yggdrasil.json`. |

## Findings the gate lets through

Trivy 0.74.0 on 2026-12-07 reports these High findings with no fix in packages
this image adds. They do not block. Each one names the git or libcurl feature
it needs, and yggdrasil must keep away from it:

| CVE | Package | Needs |
|---|---|---|
| CVE-2026-111760 | `git` 2.47.3 | `git clone --recurse-submodules` of a repo the attacker hosts. Do not clone with submodules. |
| CVE-2026-105437 | `git` 2.47.3 | A three-way merge of attacker-controlled files. Update a clone with fetch and reset, not merge or pull. |
| CVE-2026-114466 | `git` 2.47.3 | `git fast-import` / `fast-export`. Not used. |
| CVE-2026-12064 | `libcurl4t64` 8.14.1 | The curl command line tool with SFTP or SCP. git uses libcurl for http(s) only, and the image has no `curl`. |
| CVE-2026-8458 | `libcurl4t64` 8.14.1 | Negotiate (Kerberos) authentication. Public repos are cloned with no authentication. |

The runtime's own High findings with no fix also pass: `libacl1`
CVE-2026-54369 and `libsystemd0` CVE-2026-16742, the same as muninn's
(`docs/runtime-image.md`).

The gate does not look at Medium findings, so a Medium with a fix passes too.
At the time of writing that is `hono` and `@hono/node-server` (npm) and
`libc6`.

The two openssl findings with a fix (CVE-2026-107494, CVE-2026-124709) are
listed in `build/trivy-unntak-yggdrasil.json` until 2027-01-06. Both are in
OpenSSL's QUIC code. Unlike muninn, this image does load the system OpenSSL:
`git-remote-https` uses libcurl, which uses OpenSSL for TLS. git asks libcurl
for HTTP/1.1 or HTTP/2 over TCP and never enables HTTP/3 or Alt-Svc, so no QUIC
connection is opened. Remove the entries when the base moves to a DHI release
with openssl 3.5.10.

## First deploy

Rune runs it. It creates the Cloud SQL instance `melosys-yggdrasil`, which
takes several minutes.

1. Pick the yggdrasil commit. It must carry the nais entrypoint, and its
   lockfile must pass the scan (see "Before the first deploy" below).
2. Dispatch, and watch the run. The run shows up in `gh run list` a few
   seconds after `gh workflow run` returns, so wait for a run created after
   the dispatch rather than taking the newest one:

   ```sh
   since=$(date -u +%Y-%m-%dT%H:%M:%SZ)
   gh workflow run deploy-yggdrasil.yml -R navikt/melosys-muninn -f yggdrasil_ref=<full sha>
   for i in $(seq 30); do
     id=$(gh run list -R navikt/melosys-muninn -w deploy-yggdrasil.yml -e workflow_dispatch --json databaseId,createdAt \
       -q "map(select(.createdAt >= \"$since\")) | last | .databaseId // empty")
     [ -n "$id" ] && break
     sleep 2
   done
   gh run watch -R navikt/melosys-muninn "$id"
   ```

   If the loop ends with no id, pick the run from `gh run list -R
   navikt/melosys-muninn -w deploy-yggdrasil.yml`.

3. The deploy step may go red while nais creates the instance: the pod has no
   database secret yet, or the database does not answer, so the rollout times
   out. Do not redeploy. The pod recovers by itself once the instance is ready.
   Check the instance:

   ```sh
   kubectl --context prod-gcp -n teammelosys get sqlinstance melosys-yggdrasil
   ```

   `READY` must be `True`. While it is `False`, `kubectl describe` shows the
   reason.
4. Read the pod log:

   ```sh
   kubectl --context prod-gcp -n teammelosys logs -l app=melosys-yggdrasil --tail=100
   ```

   It must show `Database TLS:` naming `sslrootcert`, `sslcert`, `sslkey` and
   `sslmode=verify-ca` (not `off (plain URL)`), `Applying migration:` for each file in
   `db/migrations/` and `Applied N migration(s).` on the first boot (`No
   pending migrations.` later), `schema_migrations records all N
   migration(s).`, and `MCP server listening on http://0.0.0.0:9130/mcp`. The
   first migration creates the `vector` extension as the app user, which the
   app user may do (`docs/db-setup.md`, "Measured 2026-09-12").
5. Wait for readiness:

   ```sh
   kubectl --context prod-gcp -n teammelosys wait --for=condition=ready pod -l app=melosys-yggdrasil --timeout=600s
   ```

   It must return `condition met`.

Nothing outside the namespace can reach the pod, and inside it only
melosys-muninn may. muninn's own outbound rule and its MCP configuration for
yggdrasil come in a later change.

A later deploy is the same dispatch. `Recreate` stops the old pod before the
new one starts, so yggdrasil is down for one boot.

### Before the first deploy

The scan of yggdrasil `84b04da` (the container work) stops on one Critical and
two fixable Highs in `cross-spawn` 7.0.6, which `@modelcontextprotocol/sdk`
pulls in; all three are fixed in 7.1.1. The exception list takes no Critical,
so the remedy is in yggdrasil: an `overrides` entry `"cross-spawn": "^7.1.1"`
and a refreshed `bun.lock` (which gives 7.1.2). An image built that way passes
the scan with this repo's exception list.
