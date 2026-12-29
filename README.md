# melosys-muninn

The deploy artifact for running muninn on nais. It holds everything NAV-specific
— the manifest, the ingresses, the tenant, the group ids, the bot persona — so
that the muninn repo itself carries none of it. The public muninn repo is named
in exactly one place: `MUNINN_REPO` in `.github/workflows/deploy.yml`.

**Nothing here is a fork.** The image is built from public muninn at a pinned
ref — a tag, or a full 40-character commit SHA — with this repo's `bots/` folder
overlaid into the build context. There is no vendored source. The Dockerfile is
this repo's own `build/Dockerfile.nais` (hardened, shell-free runtime), which
mirrors upstream's and stops the deploy when upstream's build or entrypoint
changes; see `docs/runtime-image.md`. Public muninn carries no tags today, so in
practice the first deploy names a SHA; see the deploy section below.

## A second app: melosys-yggdrasil

The repo also deploys **melosys-yggdrasil**, public
[yggdrasil](https://github.com/RuneLind/yggdrasil) (code search and call graphs
over MCP) for the melosys bot. It is a separate Application with its own
manifest (`nais/yggdrasil/`), Dockerfile (`build/Dockerfile.yggdrasil`), Trivy
exception list (`build/trivy-unntak-yggdrasil.json`), Cloud SQL instance and
workflow (`.github/workflows/deploy-yggdrasil.yml`, dispatched with a
yggdrasil tag or full SHA). It has no ingress, takes traffic only from
melosys-muninn, and reaches only `github.com`. It indexes melosys-eessi and
melosys-api (Java and Kotlin) and melosys-web (TypeScript, with its `.js` and
`.jsx` files parsed as TSX), and the melosys bot reaches it as the
`yggdrasil` server in `bots/melosys/.mcp.json`. Everything else on this page
is about muninn. The image, its checks, the first-deploy runbook and how the
bot is connected: `docs/yggdrasil.md`.

## A third app: melosys-jira-sok

The repo also holds and deploys **melosys-jira-sok**, a small search over the
team's Jira issues for the melosys bot, over MCP. All of its code is here
(`build/jira-sok*.ts`), with no dependencies. It has its own manifest
(`nais/jira-sok/`), Dockerfile (`build/Dockerfile.jira-sok`), Trivy exception
list (`build/trivy-unntak-jira-sok.json`) and workflow
(`.github/workflows/deploy-jira-sok.yml`, which deploys `main`). It has no
ingress and no database, takes traffic only from melosys-muninn, and reads one
file from a private bucket. The bot is not connected to it yet. What it does,
how the file gets there and the first-deploy runbook: `docs/jira-sok.md`.

## Why `CLAUDE.md` and `claude-cli` appear in this repo

muninn is the upstream application, and these are its identifiers — not a
statement about how this code was written. `CLAUDE.md` is the filename muninn
discovers a bot by (`src/bots/config.ts`); `claude-cli` and `claude-sdk` are
members of its connector enum; `CLAUDE_CODE_USE_VERTEX` and
`ANTHROPIC_VERTEX_PROJECT_ID` are the Agent SDK's env names, and nothing here
sets them — every occurrence is a comment or a doc line explaining the absence.

This pod runs none of those paths. The bot pins `openai-compat` against Vertex,
and `build/Dockerfile.nais` installs no Claude CLI, so it carries no `claude`
binary at all — `deploy.yml` asserts both against the pushed image before it
deploys. `docs/bot-folder-notes.md` §2 says what the connector pin buys.

The names stay as upstream spells them. A local rename would leave the guards
asserting something the pod does not boot on, which is the one thing they exist
to prevent.

## Layout

| Path | What it is |
|---|---|
| `nais/app.yaml` | The Application manifest. Templated with `{{ }}`; every comment in it explains a constraint that is easy to "simplify" into an outage. |
| `nais/vars.json` | The values. Ships full of `REPLACE_ME_` — see `docs/PREREQUISITES.md`. |
| `nais/varsler.yaml`, `nais/yggdrasil/varsler.yaml`, `nais/jira-sok/varsler.yaml` | The alert rules, one file per app, applied by that app's deploy workflow. See "Alerts" below. |
| `bots/melosys/` | The bot: persona, `config.json`, and a `.mcp.json` with three servers: `yggdrasil`, the code tools at `http://melosys-yggdrasil/mcp` (see `docs/yggdrasil.md`), `jira-sok`, the Jira search at `http://melosys-jira-sok/mcp` (see `docs/jira-sok.md`), and one that starts the fag wiki search server (`wiki-sok`) with every key the deployment spec and its `envFrom` secrets set blanked, except its three `WIKI_*` keys; what Kubernetes, the image and muninn add is not blanked, and the server deletes all but those three from its own environment at start. Copied into `bots/` in the build context. See `docs/bot-folder-notes.md` §4. |
| `.github/workflows/deploy.yml` | Check out muninn at a pinned ref → resolve it to a SHA → assign the Vertex base URL → overlay → build and push → pull the digest → assert → scan → deploy. |
| `build/Dockerfile.nais` + `build/nais-entrypoint.ts` | The deployed image: Docker Hardened Images Bun, no shell, and a shell-free entrypoint. See `docs/runtime-image.md`. |
| `build/upstream-dockerfile-pin.txt` | The sha256 of upstream's whole `Dockerfile` and `scripts/docker-entrypoint.sh`, and its `scripts.start`, as last mirrored. The workflow stops when any of them changes. |
| `nais/step-zero/` | The stub `Application` and its own vars file, for proving the WebSocket upgrade **before** buying Cloud SQL and the GCP project. |
| `nais/provision-job.yaml` + `nais/provision-netpol.yaml` | The one-shot schema step, as a Naisjob. Applied by hand, not by a workflow — `kubectl debug` is unavailable to the team and the job needs a NetworkPolicy nais will not generate for it. See `docs/db-setup.md`. |
| `nais/yggdrasil/` | The second app, melosys-yggdrasil: its `app.yaml` and `vars.json`. See `docs/yggdrasil.md`. |
| `build/Dockerfile.yggdrasil` | The yggdrasil image: the DHI Bun base with `git` and `rg` copied in and the embedding model baked. |
| `build/trivy-unntak-yggdrasil.json` | The yggdrasil image's Trivy exception list, read by `deploy-yggdrasil.yml`. |
| `.github/workflows/deploy-yggdrasil.yml` | Check out yggdrasil at a tag or full SHA → resolve it to a SHA → build and push → pull the digest → check → scan → deploy. |
| `.github/workflows/trivy-vakt.yml` | Every Monday: scan the deployed image of every app with the deploy gate's rules, and open or update one issue per app. See `docs/runtime-image.md`, "The weekly scan". |
| `.github/dependabot.yml` | Weekly version updates for the GitHub Actions. |
| `docs/yggdrasil.md` | What melosys-yggdrasil is, what its deploy checks, and the first-deploy runbook. |
| `.github/workflows/step-zero.yml` | Builds the echo image → pushes it → applies the stub. Deliberately separate from `deploy.yml`, which refuses while `vars.json` holds a `REPLACE_ME`. |
| `build/echo/` | The WebSocket echo image step zero deploys. Built by the workflow above; it has nothing to do with the muninn build. |
| `scripts/publiser-felles-wiki.ts` | The curator's publish and retract script for the felles-wiki bucket: path, size and identifier checks, then an upload of the scanned bytes (`gcloud storage cp -`); `--fjern` deletes. A page goes up with the data files its `<Query>`, `<CaseBoard>`, `<DeltaTable>`, `<Diagram>` and `<Steps>` name, and each archify diagram's HTML sibling (a port of muninn's rule, tested against a copy of muninn's `src/wiki/page-file-refs.cases.json`); a CSV column with a NAV ident is dropped from the uploaded copy, and the copy is scanned again. A root `.work-map.json` goes up only as an areas map (`kind: "areas"`, the pod's version, and every top-level field of muninn's `areasMapSchema` with its type, including the small `windows` and `workWiki` objects and a finite number where a number goes; the areas, issues and pages inside are not checked) marked `"aliasert": true`, the aliased copy from the fag wiki publishing and never the laptop's map, scanned value by value. The fag quiz bank, `.quiz/<name>.md` one level deep at the root (the shape muninn's mirror admits), goes up scanned like a page but with no page-only rule (culled, data files, image warning, reader address). A root `.efforts.json` (the effort rail without prose, from muninn's work map) goes up first by name (`--bucket <bucket> -- <wiki-root> .efforts.json`, which lists the bucket, marks every effort the bucket's copy lacks or names otherwise, and asks), then follows each page run that uploads a page, `--synk` and `--fjern`, built for the pages in the bucket, checked and scanned; a page run, `--synk` and an upload by name never put it or an areas map into a bucket that holds the other (`--fjern` of a page still rewrites an effort file that is already there). `--fjern --bucket <bucket> -- .efforts.json` deletes it. Its seven steps are tested against a copy of muninn's `src/wiki/work-map/efforts-file.cases.json`; see docs/PREREQUISITES.md, «The effort file». |
| `scripts/publiser-jira.ts` | Builds the file with the team's Jira issues from Huginn's collection, refuses it if anything in it is shaped like a fødselsnummer (`build/identnummer.ts`), and uploads it to the bucket in `build/jira-fil.ts`, which is also the file's format. See `docs/jira-sok.md`. |
| `build/jira-sok.ts` + `jira-sok-hent.ts` + `jira-sok-indeks.ts` + `jira-sok-kjerne.ts` | The Jira search server: `/mcp` with the tools `jira_sok` and `jira_les`, the reader of the bucket, the index in memory, and the tools with the masking of identity numbers. See `docs/jira-sok.md`. |
| `nais/jira-sok/`, `build/Dockerfile.jira-sok`, `build/trivy-unntak-jira-sok.json`, `.github/workflows/deploy-jira-sok.yml` | The third app's manifest, values and alert rules, its image, its Trivy exception list and its deploy. |
| `scripts/jira-sok-bildesjekk.sh` | Starts the Jira search image as the pod does, with a made-up issue, and calls both tools. Run by the deploy; also works on a locally built image. |
| `build/svar-skanner.ts` | The answer scanner muninn loads through `WIKI_ANSWER_SCANNER`: `scanAnswer` runs the publish script's scanner over an answer to a `<Question>` card. It passes e-mail addresses and NAV idents, always refuses a fødselsnummer, D-nummer or H-nummer, and passes an organisasjonsnummer, which is public. Same rule as the script uses for pages. The workflow copies it and the script into the image under `/app/nais-skanner/`, and checks that it loads there. |
| `build/wiki-sok.ts` + `wiki-sok-env.ts` + `wiki-sok-kjerne.ts` | The fag wiki search server: an MCP server over stdio with two tools, `fagwiki_sok` (literal search over the `.md` pages) and `fagwiki_les` (one page, up to 400 lines). It serves its root only when the root is in both `WIKI_MODEL_ROOTS` and `WIKI_READONLY_ROOTS` (both tools answer with an error otherwise) and, on Linux, is reached without a symlink anywhere in its path: when the root exists and is reached through a symlink, both tools answer with an error; when the path cannot be resolved (a dangling symlink, or a symlinked parent whose root does not exist yet), they treat it as a root that does not exist yet (search answers that the wiki is loading) until the target exists, and answer with the error from then on. It refuses every path outside it, and answers that the wiki is loading until `index.md` and 90 % of the pages it links are present. Links to the reader are absolute when `WIKI_READER_BASE_URL` is set. The value must start with `http://` or `https://` (either case) directly followed by the host, may have a path, and must not contain a username, password, `?`, `#` or whitespace; a value that breaks one of these rules, or that `new URL` cannot parse, makes both tools answer with an error, except an empty `@` or `:@` before the host, which is accepted and dropped. An accepted value is normalised by `new URL` (lower-case host, default port dropped, `\` in the path becomes `/`). Unset gives relative links. The chat makes a link only of `[text](url)` or `<url>`, never of a bare URL, so a link is clickable only when the model writes it as a markdown link. The workflow copies it under `/app/nais-skanner/build/` and runs `scripts/wiki-sok-bildesjekk.sh` against the pushed image, which also starts it from `bots/melosys/.mcp.json` through muninn's `connectToServer`. `bots/melosys/.mcp.json` starts it on `/tmp/wikis/melosys-fagwiki`; it gets its three values from the pod, where `nais/app.yaml` sets `WIKI_MODEL_ROOTS` to that root and `WIKI_READER_BASE_URL` to `{{ ingress }}` as it sets `MUNINN_ALLOWED_ORIGINS`. A deploy step fails when a bot runs `wiki-sok` and `nais/app.yaml` has no `WIKI_READER_BASE_URL` entry whose value is `"{{ ingress }}"` or an `https://` URL, when the server's root argument is not a whole entry of both `WIKI_MODEL_ROOTS` and `WIKI_READONLY_ROOTS` there, or when a `.mcp.json` `env` sets `WIKI_READER_BASE_URL`. The persona tells the model to write links as markdown links (see `docs/bot-folder-notes.md` §4). |
| Tests | `bun test scripts/ build/` runs the tests (no install step; Bun only). The `bun-test` job in `fnr-guard.yml` runs them on every pull request and fails on any skipped test except the three that need `MUNINN_KILDE`. |
| `scripts/varsler-promtool.ts` | Renders the alert rules as the deploy does and runs `promtool` on them in Docker, with the series in `scripts/varsler.promtool.yaml`. The `bun-test` job runs it on every pull request. |
| `CODEOWNERS` | The team, on everything. This repo is public and takes outside pull requests. |
| `docs/` | The prerequisites, the schema runbook, step zero, why the bot folder looks the way it does, and every form of the pipeline's guards that was wrong. |

## The overlay, and the two things that make it land

Public muninn's `.dockerignore` excludes `bots/` — it must, because the folders
are gitignored and a developer building locally must not bake whichever bots are
on their laptop into an image. This deployment needs exactly the opposite for
exactly one folder.

So the workflow **derives** the build-context ignore: it copies this repo's
`bots/` over the checkout's and strips the `bots/` line out of
`./muninn/.dockerignore`, which is the file the build action reads at the
context root. There is deliberately **no checked-in second copy** of that file.
An earlier version of this repo carried one (`build/Dockerfile.dockerignore`,
relying on BuildKit preferring `<dockerfile>.dockerignore`), and it was a
hand-maintained duplicate whose own header said "keep it in sync" with nothing
enforcing it — an exclusion added upstream would have been silently dropped from
the image.

Deriving it means the removal is **guarded**:

```bash
grep -q '^bots/$' muninn/.dockerignore || { echo "::error::…"; exit 1; }
grep -v '^bots/$' muninn/.dockerignore > /tmp/di && mv /tmp/di muninn/.dockerignore
```

An upstream rename now breaks the build instead of passing quietly.

Two more things about that step are not optional, and both were found by
building it:

- **`rm -rf muninn/bots` first.** Public muninn *tracks* `bots/jarvis/`, so
  dropping the exclusion lets jarvis ride along — measured, the first build
  produced `bots/ baked into the image: CLAUDE.md jarvis melosys`. A pod that
  discovers jarvis offers it to a colleague in the picker, with a wikiDir that
  does not exist and MCP servers that need `uv`. This repo's `bots/` is the whole
  set, not an addition.
- **Assert the EXACT SET afterwards.** `COPY bot[s] ./bots/` tolerates an absent
  folder, so a build that copies *nothing* succeeds. Too few is a
  CrashLoopBackOff; too many is a broken bot in front of a colleague.

## The one value the workflow writes into the bot folder

`bots/melosys/config.json` ships with `"baseUrl": "REPLACE_ME_vertex_baseurl"`,
and the workflow fills it in — building
`https://<host>/v1/projects/<project>/locations/<region>/endpoints/openapi` from
`gcp_project` and `vertex_region` and `jq`-assigning it into the copy it
overlays. nais VARS templating rewrites only the manifest, never files under
`bots/`, so without this the project and the region would live in four places
that nothing compares — and both mismatches are silent (a wrong project is a
Google `403` with no retry and no diagnostic; a wrong region is an egress
allowlist naming a host nothing dials).

The step order around it is load-bearing and the workflow says so in place:
refuse a placeholder in the vars file → assign → refuse a placeholder in the bot
folder. The last one is a **backstop**, which is why the checked-in key must
exist: a `jq` assign would happily create a missing one, and then the grep would
have nothing to catch.

## Deploying

New to running this, or is something wrong? Start with
[docs/drift.md](docs/drift.md) (in Norwegian): deploy a SHA, roll back, read a
red run.

`workflow_dispatch` with a muninn tag or a **40-character commit SHA**. The
guard is positive rather than a list of names to refuse: it fetches the remote's
ref list once and compares exact fields, so a branch, a `refs/heads/…` spelling
and a glob are all refused, and a tag is accepted only if it is really there. A
SHA is accepted on shape alone — nothing can ask a remote whether an arbitrary
commit exists — so a short SHA is refused and a typo'd one fails later in
`actions/checkout`. The point is that a rollback has to be "redeploy X", not
"hope main has not moved". Whatever is dispatched is resolved to a commit SHA
immediately, and that SHA is what the GAR tag (`muninn-<sha>`) and the pod's
`MUNINN_REF` carry: a tag can be moved upstream. Public muninn has no tags
today, so the first deploy will name a SHA.

From a laptop, `make deploy` does the whole round: it resolves muninn
`main` to a SHA, checks the upstream pin before dispatching, watches the run
and then checks that the deployment's `MUNINN_REF` is that SHA and that the
pod is ready. The ingress itself cannot be checked from outside on
`ansatt.nav.no`: the domain answers every host with its own login, so the
script says so and you open `/chat` in a browser. `make deploy-sjekk` runs
only the pre-dispatch checks — the ref, the upstream pin, and a read of the
running deployment's `MUNINN_REF` — and starts nothing.
To
deploy a specific tag or SHA, run `scripts/deploy.sh <tag|sha>` (prefix
`DRY_RUN=1` to check only); the make targets take no ref. It needs `gh`, `jq`,
`kubectl` on context `prod-gcp` and naisdevice.

Migrations run on every boot, before readiness, a migration that adds a table
included: the entrypoint lets a database behind the image through
to `db/migrate.ts`, then checks the schema again. `docs/db-setup.md`, "A muninn
ref that adds a table", has the steps, and "Migrations while the old pod
writes" has what to read before deploying a ref whose migrations lock or
backfill a busy table.

Before the first deploy, work through **`docs/PREREQUISITES.md`**. §1–§10 are
ten items and each one alone makes the pod useless; §0 is not one of them, it
is a proof to run *before* buying the expensive ones. The slowest is not
engineering work at all: the Entra app registration with admin consent. The
model question is **answered** — Gemini 3.8 Flash on Vertex's `eu`
multi-region over its OpenAI-compatible endpoint (2.5 Flash in `europe-north1`
until 2026-12; see `docs/PREREQUISITES.md` §7).

## What this pod is

- **prod-gcp, as `melosys-muninn`**, with its own Entra group in tenant
  `nav.no`. It ran in dev-gcp as `melosys-muninn-q2` until 2026-10. Colleague
  chat content is personopplysninger. Each message is deleted 90 days after it
  was written, on a muninn SHA new enough to do it;
  [what stays or lives longer](docs/PREREQUISITES.md#chat-text-retention).
- **One ingress**, on `ansatt.nav.no`. `MUNINN_ALLOWED_ORIGINS` is derived
  from it rather than maintained beside it. That domain authenticates through
  a single shared SSO client ahead of the sidecar, so whether this app's group
  gate takes part in the login has to be checked once after the first deploy —
  `docs/PREREQUISITES.md` §4 has the test.
- **No dev deployment.** `melosys-muninn-q2` in dev-gcp, its Cloud SQL
  instance (colleague chat content, with its backups) and the
  `melosys-felles-wiki-q2` bucket were deleted on 2026-10-12. Every page in
  the dev bucket was already in the prod one.
- **Chat, plus two read-only wikis.** `MUNINN_PROFILE=nais` drops fourteen
  route groups; the plans board, the capture verticals and the logs page are
  not registered. What is left is `/chat`, the operator dashboard, two health
  paths and — on a muninn ref that carries it — the read-only felles-wiki
  prototype and the fag wiki, each mirrored from its own private bucket. See
  `docs/PREREQUISITES.md`, "Felles-wiki (prototype)" and "Fag-wiki".
- **One human at a time in the identity sense**: every request carries an Entra
  token, introspected through the Texas sidecar. There is no loopback bypass and
  no pinned identity in this mode.
- **Three tool servers: the fag wiki search, the code tools and the Jira search.** The bot
  searches and reads the mirrored fag wiki (`fagwiki_sok`, `fagwiki_les`), and
  looks up code in melosys-eessi, melosys-web and melosys-api through
  melosys-yggdrasil
  (`search`, `symbol_context`, `read_source` and the rest), and searches and
  reads the team's Jira issues through melosys-jira-sok (`jira_sok`,
  `jira_les`), and nothing else; its persona says so.
  The root is in `WIKI_MODEL_ROOTS` as well as `WIKI_READONLY_ROOTS`, which is
  what lets the bot's own tool send those pages to the model. It also lets
  muninn check an answer (`answerSources` in `bots/melosys/config.json`): the
  names of the pages the answer links to, and the text the bot fetched from
  them, go to the bot's own model again, with the question, the one before it
  and the answer's claims, in up to two rounds. muninn's other model features
  stay off on the root. Tool results are not kept on traces
  (`TRACING_CAPTURE_TOOL_OUTPUTS=false`). huginn is not on nais, so there is no
  knowledge search beyond that — see `docs/bot-folder-notes.md` §4.

## Alerts

Each deploy workflow applies its app's alert rules (a `PrometheusRule`) in the
same step as the app, so a change to a rule reaches the cluster with the next
deploy of that app, not with the merge.

| Alert | Fires when | Severity |
|---|---|---|
| `MelosysMuninnStarterPaaNytt`, `MelosysYggdrasilStarterPaaNytt`, `MelosysJiraSokStarterPaaNytt` | one container in the app's pod, the login proxy and other sidecars included, has restarted three times in an hour, or four times in six hours | warning |
| `MelosysMuninnIngenKlarPod` | no pod has been ready for 5 minutes, the deployment is scaled to zero or gone, or the metric is missing | critical |
| `MelosysYggdrasilIngenKlarPod` | the same for 45 minutes | warning |
| `MelosysJiraSokIngenKlarPod` | the same for 5 minutes | warning |

The wait in the table is also roughly the time from the outage to the message.
A restart alert names the container and the pod. It stays on for two hours
after its condition has ended, at most four hours after the last restart, so a
loop gives one message and not one per restart. A loop that restarts less often
than every two hours gives no alert, and neither does one crash a day.

yggdrasil waits 45 minutes because a deploy stops it first (`Recreate`): the
three deploy steps that rolled out a new image on 8 and 9 December 2026 took
14, 16 and 28 minutes. A deploy that builds the whole index again (an empty
database, or a ref that bumps `EXTRACTOR_VERSION`) can take up to 95 minutes
and then gives one alert, which ends when the pod is ready.

One case gives a red deploy run and no alert: a new muninn pod that never gets
ready and never restarts, while the old one serves.

### What to do

The commands need `kubectl` with context `prod-gcp`, naisdevice and a logged-in
`gh`. `scripts/deploy.sh` runs from a clone of this repo and also needs `git`,
`jq` and `shasum`. `<app>` is `melosys-muninn`, `melosys-yggdrasil` or
`melosys-jira-sok`.

**1. See what is wrong.**

```sh
kubectl --context prod-gcp -n teammelosys get deploy,pod -l app=<app>
```

- The deployment shows `READY 1/1` and the alert says no pod is ready: only the
  metric is missing, because the rule also fires without one. Do not deploy. The
  alert ends when the metric is back; if it does not come back, ask the nais team.
- A pod restarts, or is not ready: go to step 2.
- There is no deployment, or it shows `READY 0/0`: go to step 3 and deploy the
  newest SHA in the list.

**2. Read why.** `<container>` is in the restart alert; otherwise use the app's
name. Without `--previous` you get the running container's log.

```sh
kubectl --context prod-gcp -n teammelosys logs <pod> -c <container> --previous
kubectl --context prod-gcp -n teammelosys describe pod <pod>
kubectl --context prod-gcp -n teammelosys get sqlinstance <app>   # not melosys-jira-sok, which has no database
```

In `describe`, "Last State" says how the container stopped; `OOMKilled` means it
ran out of memory (`resources` in the app's `app.yaml`). muninn and yggdrasil
need their database to get ready, so `sqlinstance` must show `READY True`. A yggdrasil pod
that logs `Indexed …` is still building its index and gets ready by itself.

**3. Roll back, when it started with a deploy.** List the last green runs, and
read which SHA a run deployed. The commit GitHub shows on the run is this
repo's, not the app's.

```sh
# muninn
gh run list -R navikt/melosys-muninn --workflow deploy.yml --status success -L 5
gh run view <run-id> -R navikt/melosys-muninn --log | grep '"muninn_ref"'
# yggdrasil
gh run list -R navikt/melosys-muninn --workflow deploy-yggdrasil.yml --status success -L 5
gh run view <run-id> -R navikt/melosys-muninn --log | grep '"yggdrasil_ref"'
```

Take the newest SHA from before the trouble started; a green run can be the one
that broke it. If no SHA passes the checks below, deploy a newer commit with a
fix instead.

**muninn.** The workflow refuses some SHAs that were green before. Check yours
first; this starts nothing:

```sh
sha=<sha>
gh api -H 'Accept: application/vnd.github.raw' \
  'repos/navikt/melosys-muninn/contents/.github/workflows/deploy.yml?ref=main' |
  grep -oE '[A-Z]+_MIN_COMMIT: [0-9a-f]{40}' | while read -r name min; do
    echo "$name $(gh api "repos/RuneLind/muninn/compare/$min...$sha" -q .status)"
  done
DRY_RUN=1 scripts/deploy.sh "$sha"
```

Every `_MIN_COMMIT` line must say `ahead` or `identical`, and the last line must
say that the workflow is not started (`starter ikke workflowen`). Otherwise:

- `SIGNATURE_MIN_COMMIT: behind`: the SHA is too old for the bot's Gemini 3
  model. This holds for every SHA deployed before 18 December 2026. To use one,
  first revert [#45](https://github.com/navikt/melosys-muninn/pull/45) (the model
  change) on `main`.
- `QUIZ_MIN_COMMIT: behind`: take a newer SHA.
- `upstream-pinnen stemmer ikke`: for an older SHA, take a newer one. For a SHA
  newer than the last deploy, mirror the upstream change and pin again, see
  `docs/runtime-image.md`, "What the deploy checks before it deploys".
- No last line and no refusal, or only `Broken pipe`: run the script again.

Then deploy it:

```sh
scripts/deploy.sh <sha>
```

Not `make deploy`, which ships the newest muninn `main`. The run builds the image
again and scans it against today's vulnerability database, so it can still go red
on a SHA that was green. Nothing is deployed then. The log names the finding, and
`docs/runtime-image.md`, "Accepted findings with a fix", says what can be
accepted. A rollback does not undo database migrations.

**yggdrasil.** Roll back only to a SHA whose `EXTRACTOR_VERSION` is at least as
high as in every SHA deployed after it, red runs that reached `Deploy to nais`
included:

```sh
gh api -H 'Accept: application/vnd.github.raw' \
  'repos/RuneLind/yggdrasil/contents/src/indexer/index.ts?ref=<sha>' | grep 'EXTRACTOR_VERSION ='
```

With a lower version the pod gets ready but refuses to update the index, so the
bot answers from old code and no alert fires. By December 2026 that rules out the
only earlier green SHA: `1757f7f` has 9, and `57e336c` has 12. Deploy a newer
commit with a fix, or leave yggdrasil down: chat and the wikis still work, and
the bot is told to say that it cannot look up code.

There is no script for this deploy:

```sh
gh workflow run deploy-yggdrasil.yml -R navikt/melosys-muninn --ref main -f yggdrasil_ref=<sha> -f cluster=prod-gcp
```

**melosys-jira-sok.** Its code is in this repo, so a rollback is a revert here,
merged, and then a new deploy:

```sh
gh workflow run deploy-jira-sok.yml -R navikt/melosys-muninn --ref main -f cluster=prod-gcp
```

A bad Jira file is not a deploy problem: see `docs/jira-sok.md`, "Taking issues
out". Leaving the app down is safe; chat, the wikis and the code tools work
without it.

All deploys take the manifest from this repo's `main`, and muninn's also takes
the bot folder. A fault that came with a change here therefore needs a revert
here, merged, and then a deploy of the same SHA.

**Channel.** The rules carry `namespace: teammelosys`, which nais's default
route sends to the Slack channel set for the team in
[Nais Console](https://console.nav.cloud.nais.io/team/teammelosys)
([nais docs](https://doc.nais.io/observability/alerting/reference/prometheusrule/)).

For another channel for these apps only, follow
[nais's guide](https://doc.nais.io/observability/alerting/how-to/prometheus-advanced/)
and make all of these changes in one PR. `alert_type: custom` takes a rule off
the default route, so without the rest its alerts go nowhere.

1. Add an `AlertmanagerConfig`, for example `nais/alertmanagerconfig.yaml`, with
   the channel in `slackConfigs` and a matcher in `route` on a label of our own,
   for example `varselkanal: melosys-muninn`. nais matches it against every alert
   in the cluster, so the value must be unique to the team. The guide reads the
   Slack webhook from a Secret named `slack-webhook`, key `apiUrl`; check that it
   exists in `teammelosys`.
   Every deploy applies the file, so do not use `{{ app_name }}` in it: that gives
   one config per app and as many messages per alert.
2. Put a backslash before every `{{` in its Alertmanager templates, as in
   `nais/varsler.yaml`; nais/deploy fills in this file too. Then change three
   lines of the guide's example. Its `text` reads annotations our rules do not
   have, so these two lines replace `*Alert:*` and `*Description:*`:

   ```yaml
   *Alert:* \{{ .Annotations.summary }}\{{ if .Labels.severity }} - `\{{ .Labels.severity }}`\{{ end }}
   *Description:* \{{ .Annotations.consequence }} \{{ .Annotations.action }} \{{ .Annotations.runbook_url }}
   ```

   Set `repeatInterval: 4h`; the example's `2m` repeats the message every two
   minutes.
3. Give every rule in the three `varsler.yaml` files both labels: `alert_type: custom` and the one the route matches. Keep `namespace`.
4. Add the new file (`deploy/nais/alertmanagerconfig.yaml`) to `RESOURCE` in the
   three deploy workflows, before `varsler.yaml`.
5. Two tests pin what you changed, and CI is red until they follow: the
   `RESOURCE` test in `scripts/varsler.test.ts`, and `exp_labels` in
   `scripts/varsler.promtool.yaml`, which needs both new labels.
6. Merge, then deploy every app.

Firing alerts are listed at <https://alertmanager.prod-gcp.nav.cloud.nais.io>.
