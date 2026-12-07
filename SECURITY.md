# Security policy

## Reporting a vulnerability

**Do not open a public issue for a security problem.**

Use GitHub's private vulnerability reporting on this repository
(*Security → Report a vulnerability*), or contact **@navikt/teammelosys**
through the team's internal channel. For NAV-wide coordinated disclosure, follow
the process at <https://nav.no/sikkerhet> / `security.txt` on nav.no.

## What is in scope

This repository is a **deploy artifact**: two nais `Application` manifests with
their variables (`nais/app.yaml` + `nais/vars.json` for muninn,
`nais/yggdrasil/app.yaml` + `nais/yggdrasil/vars.json` for yggdrasil), the
jobs and network policies beside them in `nais/`, a bot folder, the Dockerfiles
and checks in `build/`, and GitHub Actions workflows. It contains no
application source. It deploys two applications, each built from its own public
repository. No ref is pinned in this repo: each deploy run is dispatched by hand
with the ref to build (a tag or a full commit SHA), which the workflow resolves
to a commit SHA before it builds:

- **muninn** (`melosys-muninn`), from the repository named in `MUNINN_REPO` in
  `.github/workflows/deploy.yml`, at the `muninn_ref` input;
- **yggdrasil** (`melosys-yggdrasil`), from the repository named in
  `YGGDRASIL_REPO` in `.github/workflows/deploy-yggdrasil.yml`
  (`RuneLind/yggdrasil`), at the `yggdrasil_ref` input.

So a report about this repository is usually one of:

- a value that should not be here (see below),
- a manifest or workflow setting that weakens the deployment — the sidecar
  configuration, the group gate, the egress allowlist, the origin list, or the
  workflow's triggers and permissions,
- a supply-chain concern in the pipeline: how a dispatched muninn or yggdrasil
  ref is checked and resolved, the actions it uses, or what lands in the images.

Application vulnerabilities belong in the application's own repository: muninn's
for melosys-muninn, `RuneLind/yggdrasil` for melosys-yggdrasil.

## What is deliberately *not* a secret here

Everything in `nais/vars.json` and `nais/yggdrasil/vars.json` is infrastructure
naming — namespace, team, ingress hostnames, the Entra tenant, a group object
id, a GCP project id and a region. Those are public across `navikt` by the
hundred; access is granted by Entra group membership and GCP IAM, not by the
obscurity of an identifier.

There is **no model credential anywhere in this repo**. The pod authenticates to
Vertex AI with its own workload-identity service account.

The one thing that must never be committed here is the **admin `oid` list**: an
`oid` is a stable personal identifier for a named human in the directory. It
lives in a Kubernetes secret (`docs/PREREQUISITES.md` §10) and is mounted with
`envFrom`. A pull request that reintroduces it as a variable is a security bug,
not a convenience.

## Scope of the deployment itself

This is a **prod-gcp** deployment (it ran in dev-gcp until 2026-10).
Colleague chat content is personopplysninger and lands in two Cloud SQL stores
(`messages`, `activity_log`) keyed to a NAVident. Retention is still an open
question; moving to prod-gcp did not answer it. See `docs/PREREQUISITES.md`.
