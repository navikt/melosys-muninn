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

## What it indexes

`YGGDRASIL_REPOS` in `app.yaml` lists the repos, as JSON (yggdrasil's README,
"Repo sync"): melosys-eessi and melosys-api (Java and Kotlin), and
melosys-web (TypeScript and TSX; yggdrasil parses `.js` and `.jsx` as TSX),
all public. The pod clones each one
anonymously into `/tmp/repos` at boot, indexes it, and fetches its default branch again every ten minutes. A
private repo cannot be listed: its anonymous clone fails, and no credential
reaches the pod. melosys-skjema-api is public too, and not listed.

yggdrasil builds a call graph for all three repos (yggdrasil's README,
"TypeScript calls"). In melosys-web, `symbol_context` gives as callers the
functions, components and class methods that call a symbol or render it as
JSX (`<Nav.Alert>` counts), through an import, a namespace chain (`Nav.Alert`,
`Api.Trygdeavgift.hentBeregnetTrygdeavgift`) or the same file. A TypeScript symbol's qualified name is `<file path without
extension>.<name>` (`src/hooks/useCallbackState.useAsyncCallbackState`); a
short name works too. From yggdrasil `71e8c5e`
([RuneLind/yggdrasil#22](https://github.com/RuneLind/yggdrasil/pull/22)),
`symbol_context` and `impact` answer with a `candidates` list instead when
several names match, when the name exists in several repos and the call names
none, or when only the last part of a dotted name matches. Overloads share one
name and are answered together, with a list `overloads` that says which is
which. Before that commit `symbol_context` listed candidates for a short name,
`impact` took full names only, and both answered for one overload. The
graph has no edge for a call on a variable, prop or destructured value, nor
for code at the top level of a module, which includes calls directly inside
test-framework callbacks (`describe`, `it`, `test`, `test.describe` and
similar): a test file's calls appear only from its helpers declared outside
them, such as `renderComponent`, or as a `function`. The
persona therefore falls back to `search_pattern` when `callers` is empty,
says so, and never calls the list of test callers complete.

The pod becomes ready only once every listed repo has been indexed once. On an
empty database that is a full index: the first deploy, and a yggdrasil ref
that bumps `EXTRACTOR_VERSION`. Measured 2026-12-09 at yggdrasil 57e336c
(`EXTRACTOR_VERSION` 12) for the three repos from an empty database, one
server process from boot to ready with embeddings, natively on an arm64
laptop: 366 s and 2,290 CPU-seconds (user + sys), peak RSS 1.52 GiB.
melosys-eessi: 544 files, 4,621 symbols, 6,526 edges, indexed in 40.7 s
(36.0 s of it embedding). melosys-web: 1,958 files including 435 `.js` and
`.jsx`, 4,482 symbols, 6,745 edges, 47.0 s (33.1 s embedding). melosys-api:
2,193 files, 32,545 symbols, 53,747 edges, 265.3 s (236.0 s embedding).
Embedding takes most of the time (305 of the 353 s the three repos took). The
pod requests half a core and has no CPU limit; held to its request
(CPU-seconds / 0.5), the full index takes 76 minutes, against 77 by the same
method on 2026-12-08. The deploy step therefore waits 95 minutes, about 24 %
above that (`TIMEOUT: 95m` in `deploy-yggdrasil.yml`, against nais/deploy's
default of 10). A run that still overruns is reported red by nais/deploy
while the pod keeps indexing: read the pod, not the run. A later deploy
re-indexes only changed files. A repo added to the list adds its own first
index to the next deploy, and the bot has no code tools until it is done:
the pod is replaced (`Recreate`) and is not ready before every listed repo
is indexed.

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
and of the two Dockerfiles edit only `build/Dockerfile.yggdrasil`.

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
listed in `build/trivy-unntak-yggdrasil.json` until 2027-02-17. Both are in
OpenSSL's QUIC code. Unlike muninn, this image does load the system OpenSSL:
`git-remote-https` uses libcurl, which uses OpenSSL for TLS and can do HTTP/3.
git asks libcurl for HTTP/1.1 or HTTP/2 over TCP and never enables HTTP/3 or
Alt-Svc, so no QUIC connection is opened. Remove the entries when the base
moves to a DHI release with openssl 3.5.10.

The `libc6` High finding CVE-2026-136270 (fixed in 2.41-12+deb13u6) is listed
in `build/trivy-unntak-yggdrasil.json` until 2027-02-17, as in muninn's
`build/trivy-unntak.json` (`docs/runtime-image.md`). It needs a program the kernel runs with AT_SECURE,
for example setuid, setgid, file capabilities or an LSM exec transition. The
image has no setuid, setgid or file-capability file and does not run as root.
Remove the entry when the base moves to a DHI release with libc6 deb13u6. The
newest DHI base carried this fix and the openssl one on 2026-12-19
(`docs/runtime-image.md`, "Accepted findings with a fix").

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
   kubectl --context prod-gcp -n teammelosys wait --for=condition=ready pod -l app=melosys-yggdrasil --timeout=5700s
   ```

   It must return `condition met`. With repos listed, readiness waits for
   the first index (see "What it indexes"), so this waits as long as the
   deploy step's `TIMEOUT` (95 min).

Nothing outside the namespace can reach the pod, and inside it only
melosys-muninn may.

A later deploy is the same dispatch. `Recreate` stops the old pod before the
new one starts, so yggdrasil is down for one boot.

### Before the first deploy

The scan of yggdrasil `84b04da` (the container work) stops on one Critical and
two fixable Highs in `cross-spawn` 7.0.6, which `@modelcontextprotocol/sdk`
pulls in; all three are fixed in 7.1.1. The exception list takes no Critical,
so the remedy is in yggdrasil: an `overrides` entry `"cross-spawn": "^7.1.1"`
and a refreshed `bun.lock` (which gives 7.1.2). An image built that way passes
the scan with this repo's exception list.

## Connecting the melosys bot

The bot reaches yggdrasil as the `yggdrasil` server in `bots/melosys/.mcp.json`,
`{"type": "http", "url": "http://melosys-yggdrasil/mcp"}`, through the
outbound rule `application: melosys-yggdrasil` in `nais/app.yaml` and the
inbound rule above. Why each part looks the way it does:
`docs/bot-folder-notes.md` §4. The persona (`bots/melosys/CLAUDE.md`, «Slik
bruker du kodeverktøyene») tells the model when to use the tools and to link
each symbol with the tool's `github_url`.

Rune runs these steps, in this order. Both deploys need refs this repo does not
pin: a yggdrasil commit that reads `YGGDRASIL_REPOS`
([RuneLind/yggdrasil#16](https://github.com/RuneLind/yggdrasil/pull/16), the
commit it lands as on yggdrasil `main`), and a muninn ref that carries two
muninn PRs, both squash-merged into muninn `main`:
[RuneLind/muninn#954](https://github.com/RuneLind/muninn/pull/954) (opens a new
session when yggdrasil restarts; commit `fce60b7`) and
[RuneLind/muninn#960](https://github.com/RuneLind/muninn/pull/960) (strips
`$schema` and `additionalProperties` from MCP tool schemas before they reach
Gemini; commit `de254bc`, after `fce60b7`). yggdrasil's ten tool schemas
carry `$schema`, which Gemini's function declarations may reject.

Without muninn#960 the whole bot can fail, not only the code tools: muninn
loads every MCP tool the bot has before the agent loop
(`loadToolsForBot` in muninn's `src/ai/connectors/openai-compat-tools.ts`,
called from `openai-compat.ts`) and sends them as `tools` in every request.
If Vertex refuses a keyword in one schema, it refuses the request, so every
melosys `/chat` turn answers HTTP 400, questions on the fag-wiki included,
from the bot's first turn after the muninn deploy: muninn reads the bot's
`.mcp.json` and connects every server in it by itself, yggdrasil included,
without waiting for step 5. This holds for any muninn deploy after the
melosys-muninn PR that brings this section is merged, a redeploy of the
`MUNINN_REF` in prod included, because the image then carries the `yggdrasil`
entry. So deploy muninn `main` at or after `de254bc`, never an older ref.

0. Merge yggdrasil#16 and the melosys-muninn PR that brings this section,
   in either order: no workflow deploys on a push to `main` (the push runs
   `fnr-guard.yml` and GitHub's CodeQL scan, which deploy nothing). What
   matters is that both are merged before either deploy, because both
   deploys read this repo's `main`, not a branch: `deploy-yggdrasil.yml` is
   dispatched from the default branch, and `scripts/deploy.sh` reads
   `deploy.yml` and `nais/vars.json` from `navikt/melosys-muninn` `main`.
   Deployed before the merge, yggdrasil gets `YGGDRASIL_REPOS: "[]"` (its log
   shows `sync: 0 repo(s)`, not the `sync: N repo(s)` line in step 1), and
   the muninn image has no `yggdrasil` entry (step 5 answers `Server not found
   in config`). The stripping in muninn#960 is not verified against Vertex;
   step 4 is where that shows.
1. Deploy yggdrasil with the commit yggdrasil#16 lands as, as in "First
   deploy", steps 2, 4 and 5. The log must show one
   `sync: N repo(s) into /tmp/repos, every 600 s: …` line naming every repo
   in `YGGDRASIL_REPOS` (when this ran: `sync: 2 repo(s) … melosys-eessi,
   melosys-web`; since melosys-api was added, 3), an `Indexed <repo>: …` line
   for each, and no `YGGDRASIL_REPOS[…] refused` line.
2. Read the migrations the muninn ref brings since the one in prod, as
   `docs/db-setup.md`, "A muninn ref that adds a table" and "Migrations while
   the old pod writes", say. The running ref is the deployment's `MUNINN_REF`
   (`make deploy-sjekk` does not print it; it prints the tip of muninn `main`):

   ```sh
   kubectl --context prod-gcp -n teammelosys get deploy melosys-muninn \
     -o jsonpath='{.spec.template.spec.containers[?(@.name=="melosys-muninn")].env[?(@.name=="MUNINN_REF")].value}'
   ```

   Note it: step 8 redeploys it.
3. Deploy muninn with the new ref: `scripts/deploy.sh <full sha>`, or `make
   deploy` when the tip of muninn `main` is the ref. Check first that the ref
   carries muninn#960 (and with it #954, which is older):

   ```sh
   gh api repos/RuneLind/muninn/compare/de254bc3bee4b7ba44031ec862b7bbdaed40c3c0...<ref> -q .status
   ```

   Give it a full SHA of a commit on muninn `main`. `identical` or `ahead`
   means the ref is `de254bc` or a later commit on `main`, and carries both.
   `behind` means an older commit on `main` (`fce60b7` answers `behind`).
   `diverged` means a commit off `main`'s line, a PR's head commit included,
   even one with the fix in it (#960's own head `9de3361` answers
   `diverged`): deploy the commit on `main` instead. A ref GitHub does not
   find (a mistyped or too-short SHA, a deleted branch) prints a JSON body
   with `"status":"404"` and `gh: Not Found (HTTP 404)`, and exits 1.
4. Right after the deploy, ask the melosys bot a question about the fag in
   `/chat`, not one about code. yggdrasil is ready since step 1, so this turn
   connects it and sends its ten tools to Vertex; the muninn log
   (`kubectl --context prod-gcp -n teammelosys logs -l app=melosys-muninn
   --tail=200`) shows a `Loaded 10 tools from MCP server` line for
   yggdrasil. An answer means Vertex took the schemas. HTTP 400 from the
   model means it did not: go to step 8.
5. Connect the bot to yggdrasil through the admin route, logged in to
   `https://melosys-muninn.ansatt.nav.no` as an admin (in the browser's
   developer console, so the request carries the login):

   ```js
   await (await fetch("/api/mcp/connect", { method: "POST", headers: { "Content-Type": "application/json" },
     body: JSON.stringify({ bot: "melosys", server: "yggdrasil" }) })).json()
   ```

   The answer lists ten tools, among them `search`, `symbol_context` and
   `read_source` (after step 4 the route returns the connection muninn
   already holds). `Server not found in config` means the image has no
   `yggdrasil` entry in `.mcp.json`; a connection error or a timeout means the
   network (one of the two access rules) or a yggdrasil pod that is not ready.
6. The named test. In `/chat`, ask «Hvem kaller
   SaksrelasjonService.finnVedRinaSaksnummer i melosys-eessi?». Compare the
   callers in the answer with the tool's own answer:

   ```js
   await (await fetch("/api/mcp/call", { method: "POST", headers: { "Content-Type": "application/json" },
     body: JSON.stringify({ bot: "melosys", server: "yggdrasil", tool: "symbol_context",
       arguments: { qualified_name: "no.nav.melosys.eessi.service.saksrelasjon.SaksrelasjonService.finnVedRinaSaksnummer" } }) })).json()
   ```

   The callers must be the same set, and each link in the answer must open
   the cited lines on github.com. Measured locally on 2026-12-07 at
   melosys-eessi `8bfe9aa`: 20 callers, 7 in `src/main` and 13 in `src/test`
   (melosys-eessi's `exclude` keeps test code in the index).

   If the turn answers with an error instead (HTTP 400 from the model), every
   melosys turn may fail, not only code questions (see above). A rejected
   function declaration means that the deployed ref lacks muninn#960, or that
   its stripping does not cover what Vertex refuses. The muninn log gives only
   the code and the status, not which declaration it was. If a question about
   the fag fails too, go to step 8. If only the code question fails, the tool
   descriptions were accepted: do not roll back, chat works otherwise. Ask it
   again in a new conversation. If it still fails, note the time and the status
   from the log, and leave step 7 until the cause is found.
   Redeploying an older muninn ref does not help a rejected declaration: the
   image still carries the `yggdrasil` entry.
7. Redeploy yggdrasil (the same dispatch), wait for readiness, and ask one more
   code question in `/chat` without restarting muninn. It must answer from the
   tools: muninn opens a new session when the old one answers 404.
8. Rollback, only when a question about the fag answers HTTP 400 (step 4 or
   6). Take the `yggdrasil` entry out of the image:

   1. On melosys-muninn `main` (a PR, merged), delete the `yggdrasil` entry
      from `bots/melosys/.mcp.json`. In the same commit, delete the whole
      `describe("bots/*/.mcp.json: HTTP-serverne"` block from
      `scripts/yggdrasil-kobling.test.ts`: two of its tests read the entry.
      Do not use `describe.skip`, because CI refuses a skipped test.
   2. Redeploy muninn with the ref step 2 noted, `scripts/deploy.sh <full
      sha>`. The new pod's `.mcp.json` has no `yggdrasil` server, so muninn
      never connects it and sends only the tools of the servers that are left:
      the fag wiki's and Jira's. If HTTP 400 goes on, take `jira-sok` out too
      ([Connecting the bot](jira-sok.md#connecting-the-bot)). The persona
      still describes the code tools; the bot has none to call.

   Two things that look quicker do not help. `/api/mcp/disconnect` (bot
   `melosys`, server `yggdrasil`) holds the tools back only until five
   minutes after muninn loaded them (`MCP_FAILED_SERVER_RETRY_MS`, unset in
   `nais/app.yaml`); the next turn after that reconnects from `.mcp.json` and
   sends them again. Scaling melosys-yggdrasil down does not either: an HTTP
   server leaves muninn's connection map only through a disconnect, so the
   cached tools still go out with every request.
