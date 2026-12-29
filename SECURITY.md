# Security policy

## Reporting a vulnerability

**Do not open a public issue for a security problem.**

Use GitHub's private vulnerability reporting on this repository
(*Security → Report a vulnerability*), or contact **@navikt/teammelosys**
through the team's internal channel. For NAV-wide coordinated disclosure, use
the contact in NAV's <https://www.nav.no/.well-known/security.txt>.

The one exception is automated: `.github/workflows/trivy-vakt.yml` opens a
public issue when its weekly scan of a deployed image has findings that the
deploy gate stops on, when an exception in a Trivy list has ended or ends within
14 days, when it is uncertain which image runs, or when the scan could not run
or its issue could not be updated. An exception is named with its CVE and
packages, as it already is in the list in this repository. Other than that the
text leaves out the findings, their number and severity, and the image digest,
but a hidden checksum in it gives a short list of findings away
(`docs/runtime-image.md`, "The weekly scan").

## What is in scope

This repository is the **deploy repository** for three applications, and it also
holds code that runs in production. It contains:

- four nais `Application` manifests, each with its own variables file:
  `nais/app.yaml` + `nais/vars.json` (melosys-muninn),
  `nais/yggdrasil/app.yaml` + `nais/yggdrasil/vars.json` (melosys-yggdrasil),
  `nais/jira-sok/app.yaml` + `nais/jira-sok/vars.json` (melosys-jira-sok), and `nais/step-zero/stub.yaml` + `nais/step-zero/vars-step-zero.json`, a
  WebSocket echo stub that takes melosys-muninn's name and replaces the running
  app when `.github/workflows/step-zero.yml` is dispatched;
- a schema-provisioning `Naisjob` and its `NetworkPolicy`
  (`nais/provision-job.yaml`, `nais/provision-netpol.yaml`), applied by hand;
- the bot folder `bots/`, copied into the muninn image;
- in `build/`, the Dockerfiles, the Trivy exception lists, and **code that runs
  in production**: the muninn container entrypoint (`build/nais-entrypoint.ts`),
  the fag wiki search MCP server (`build/wiki-sok.ts`, `build/wiki-sok-env.ts`,
  `build/wiki-sok-kjerne.ts`) and the answer scanner (`build/svar-skanner.ts`),
  all copied into the muninn image; the Jira search server (`build/jira-sok*.ts`,
  `build/jira-fil.ts`, `build/identnummer.ts`), which with the fag wiki search's
  `build/wiki-sok-kjerne.ts` and the publishing script below is the whole of the
  melosys-jira-sok image; and the step-zero echo server (`build/echo/server.ts`),
  the stub's whole image;
- in `scripts/`, the wiki publishing script (`scripts/publiser-felles-wiki.ts`,
  also copied into the muninn and melosys-jira-sok images), the Jira publishing script
  (`scripts/publiser-jira.ts`), the deploy helper `scripts/deploy.sh`,
  and tests;
- six GitHub Actions workflows: `deploy.yml`, `deploy-yggdrasil.yml`,
  `deploy-jira-sok.yml`, `step-zero.yml`, `fnr-guard.yml` and `trivy-vakt.yml`.

muninn and yggdrasil themselves are built from their own public repositories.
No ref is pinned in this repo: each deploy run is dispatched by hand with the
ref to build (a tag or a full commit SHA), which the workflow resolves to a
commit SHA before it builds:

- **muninn** (`melosys-muninn`), from the repository named in `MUNINN_REPO` in
  `.github/workflows/deploy.yml` (`RuneLind/muninn`), at the `muninn_ref`
  input, with this repo's `bots/` and the `build/` and `scripts/` files above
  copied into the build context;
- **yggdrasil** (`melosys-yggdrasil`), from the repository named in
  `YGGDRASIL_REPO` in `.github/workflows/deploy-yggdrasil.yml`
  (`RuneLind/yggdrasil`), at the `yggdrasil_ref` input, with nothing copied in.

The melosys-jira-sok image and the step-zero echo image are built from this
repo alone.

So a report about this repository is usually one of:

- a value that should not be here (see below),
- a manifest or workflow setting that weakens the deployment — the sidecar
  configuration, the group gate, the egress allowlist, the origin list, or the
  workflow's triggers and permissions,
- a supply-chain concern in the pipeline: how a dispatched muninn or yggdrasil
  ref is checked and resolved, the actions it uses, or what lands in the images,
- a vulnerability in the code this repo holds: the entrypoint, the wiki search
  server, the Jira search server, the answer scanner, the publishing scripts or
  the echo server above.

A vulnerability in muninn's or yggdrasil's own code belongs in that
application's repository: `RuneLind/muninn` for melosys-muninn,
`RuneLind/yggdrasil` for melosys-yggdrasil. A vulnerability in a file this repo
copies into an image belongs here, even when it runs inside muninn.

## What is deliberately *not* a secret here

Everything in `nais/vars.json`, `nais/yggdrasil/vars.json`,
`nais/jira-sok/vars.json` and `nais/step-zero/vars-step-zero.json` is infrastructure naming — app names,
namespace, team, an ingress hostname, the Entra tenant, a group object id, a
GCP project id and its project number, a region, Cloud SQL database names and
tiers, GCS bucket names, and the name (not the content) of the admin secret.
Those are public across `navikt` by the hundred; access is granted by Entra
group membership and GCP IAM, not by the obscurity of an identifier.

There is **no model credential anywhere in this repo**. The muninn pod
authenticates to Vertex AI with its own workload-identity service account;
yggdrasil calls no model (its embedding model is in the image), and
melosys-jira-sok calls none.

Two lists must never be committed here, because each names people: the
**admin `oid` list** (`MUNINN_ADMIN_IDENTS`; an `oid` is a stable personal
identifier for a named human in the directory) and the **answer-group roster**
(`WIKI_ANSWER_GROUPS`, NAV idents). Both live as keys in one Kubernetes secret
(`docs/PREREQUISITES.md` §10) that `nais/app.yaml` mounts with `envFrom`. A pull
request that reintroduces either as a variable is a security bug, not a
convenience.

## Scope of the deployment itself

All three applications deploy to **prod-gcp** (muninn ran in dev-gcp until 2026-10).
Colleague chat content is personopplysninger and lands in three tables in
muninn's Cloud SQL database: `messages` and `activity_log`, keyed to a NAVident,
and `answer_source_checks`, which holds the claims of each checked answer and
text from the places in the fag wiki they were checked against, and is keyed to
the answer's message.
Each message is deleted there 90 days after it was written, and its row in
`answer_source_checks` with it, on a muninn SHA new enough to do it. Other
copies have their own windows, and the backups keep deleted rows longer: see
[Chat-text retention](docs/PREREQUISITES.md#chat-text-retention). yggdrasil's
own Cloud SQL instance holds only its index of public repositories.
melosys-jira-sok has no database; the Jira issues it searches are in one private
bucket, scanned for fødselsnumre before upload and masked again by the app
(`docs/jira-sok.md`).
