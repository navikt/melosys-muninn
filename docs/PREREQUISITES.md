# What the team has to supply before this deploys

Everything below is either a NAV provisioning action or a decision that is not
an engineering call. **Each one alone makes the pod useless**, which is why they
are a checklist and not a list of nice-to-haves. Nothing here can be invented
from the muninn side.

`nais/vars.json` carries a `REPLACE_ME_` placeholder for most of them, and
the deploy workflow refuses to run while any placeholder survives — a
half-filled file is the failure mode that deploys something almost-right and
quietly.

**Do not work this list by hunting `REPLACE_ME`s.** Most of these sections are
actions or decisions rather than values, and they include the two slowest things
on the list:

- **§1** — an application registration and its admin consent. The longest pole
  in the schedule, and nothing in any file marks it.
- **§10** — a Kubernetes secret created in the namespace. A cluster action.
- **§5** — no value of its own by design, and it says so in its own first line;
  the oid list it describes lives in §10's secret.
- **§6** — Cloud SQL plus the schema run. Its three `db_*` keys already carry
  working defaults, so no placeholder draws attention to it.
- **§7** — the model, decided; the value lives in the bot folder, not here.
- **§9** — a slug in the workflow, plus registry and deploy-identity access.
- **§0** — a proof to run, not a value at all.

That leaves §2, §3, §4 and §8 as the sections that *are* values you fill in
`vars.json` — and **two placeholders belong to no section at all**:
`REPLACE_ME_namespace` and `REPLACE_ME_team`. Both are the team's own nais
namespace and team slug, both come from the same place every other
`navikt`/`teammelosys` repo gets them (`melosys-console`'s own vars file is the
precedent), and both block every deploy. They are named here because a reader
working section by section would otherwise never be told where to get them.

**This repo is public**, so two rules apply to what is written down here.
*Values*: the infrastructure names — namespace, team, ingresses, tenant, project,
region — are public by the hundred across `navikt`, and the one value that is
about **people** (the admin `oid` list) has been moved out into a secret (§5,
§10). *Owners*: **every** `Owner:` line below is a GitHub team handle, never a
personal name. Filling them in with colleagues' names would publish an internal
responsibility map — who owns Entra consent, who owns the admin allowlist, who
owns Cloud SQL — which is the same disclosure in prose that `admin_oids` was in
JSON. Keep a personal name in an internal doc if the team wants one. There is no
exempt slot; a count here would only invite one.

---

## 0. Step zero — prove the WebSocket first

**Before buying any of the rest**, deploy a stub and prove that a WebSocket
upgrade round-trips through the ingress *and* the wonderwall sidecar. The socket
is the only channel a chat-only pod has; if it does not survive the sidecar,
nothing below matters.

It is first but it is not free: proving it *through the sidecar* needs
**§1, §2, §3 and §4** already in place, because `autoLogin` refuses an
unauthenticated upgrade at the sidecar and it never reaches the app. §1 is in
that list deliberately — an earlier draft of this paragraph said "§2, §3 and
§4", but the login `autoLogin` performs runs against the app registration and
its **admin consent**, so leaving §1 out describes a step zero that cannot get
past the sidecar at all. It also needs the registry and deploy-identity half of
**§9** to push and apply the stub — but *not* §6 (Cloud SQL), §7 (the GCP
project and Vertex quota) or §8 (egress), which is the whole point of running it
first.

`scripts/wonderwall-ws-harness.sh` in the muninn repo established the header
behaviour locally — a WS upgrade does arrive carrying `Authorization: Bearer`,
and the session cookie is `SameSite=Lax`. The ingress is the untested half.

**Everything step zero needs is in this repo**: `build/echo/` (the WebSocket
echo image), `nais/step-zero/` (the stub `Application` and its own six-value
vars file) and `.github/workflows/step-zero.yml`, which builds the image,
pushes it and applies the stub in one `workflow_dispatch`. Fill
`vars-step-zero.json` and dispatch it. There is deliberately **no by-hand
path** — the deploy identity below is federated inside GitHub Actions and no
human holds a credential for it. See `step-zero-websocket.md` for what to look
for once it is up.

---

## 1. An Entra app registration, with admin consent

Owner: **@navikt/teammelosys**

The nais manifest asks for it (`azure.application.enabled: true`), but consent is
a directory action. Two claim requests ride along and both are already in
`nais/app.yaml`:

- **`claims.extra: ["NAVident"]`.** Entra emits `NAVident` only for an app that
  asks — melosys-console does not, which is exactly why its own `velgUserId`
  treats it as a third-choice fallback. Without it muninn mints user ids from
  `oid`: login still works, admin still resolves (role matching covers `oid`
  too), but every id and display name becomes unreadable and there is no
  backfill.
- **`claims.groups`** — the group id from §2, for the day role resolution moves
  off the env allowlist.

## 2. A group, and the decision that it is the gate

Value: `group_muninn_bruker` — an object id (UUID).
Owner: **@navikt/teammelosys**

`allowAllUsers: false` plus one team group, exactly as melosys-console. This is
load-bearing in a way worth stating: **muninn has no in-app login allowlist.**
The sidecar group is the only thing deciding who may reach the app at all.
`MUNINN_ADMIN_IDENTS` is a second axis on top (who is an operator), never a
second gate at the door.

## 3. The tenant

Value: `tenant` — e.g. the directory melosys-console names in its own vars.
Owner: **@navikt/teammelosys**

Used twice, and they are different uses: the sidecar's
`azure.application.tenant` (which really does select a directory) and muninn's
`MUNINN_TENANT`, which is written verbatim into `user_identities.tenant` as
**provenance** and is deliberately never compared against a token's own `tid` —
Texas is the authority on which directory it introspected, and a config value
overruling it would be a second, weaker check in front of the real one.

## 4. The ingress hostname — one, and why not two

Value: `ingress` — a full `https://…` URL.
Owner: **@navikt/teammelosys**

One hostname, on `ansatt.nav.no`. It feeds `spec.ingresses`.

It is used a second time, and the second use is the one that bites.
`MUNINN_ALLOWED_ORIGINS` is **derived** from it in `nais/app.yaml`
(`value: "{{ ingress }}"`), and that variable stops the pod in two
different ways:

- an authenticating mode **refuses to boot** on an empty value, and
- the origin check compares `Origin` against this list and **never** against the
  request's own `Host` — deliberately, as a DNS-rebinding fix — so a
  *same-origin* POST from the deployed page is refused unless that page's origin
  is listed **verbatim, scheme included**. The same list gates `/chat/ws`.

A wrong value here is a pod that loads the chat page and fails every write, with
no error that names the cause.

There is deliberately **no second `allowed_origins` variable**. One would
reproduce the bug it looks like it prevents — a hostname correction updates one
value and leaves the other stale, with that same silent symptom. Give the
hostname; the origin list follows from it. That is also why the derivation
stays even though it now names a single host: the day a second ingress returns,
the list follows it rather than being remembered.

### `ansatt.nav.no` and the group gate — check once after the first deploy

The dev deployment (`melosys-muninn-q2`, tenant `trygdeetaten.no`) served only
`intern.dev.nav.no`, and dropped `ansatt.dev.nav.no` on 2026-09-12 after
measuring it. The prod deployment serves `ansatt.nav.no` with an app
registration in tenant `nav.no` and a group of its own. The measurement still
applies, so the question it raised has to be answered once in prod:

- **The domain has its own login in front of the sidecar.** On
  `ansatt.dev.nav.no`, `GET /api/live` answered `302` to the domain's
  `/oauth2/login` while the same path answered `200` on `intern.dev.nav.no`,
  with identical `autoLoginIgnorePaths`. That is wonderwall in **SSO mode**: a
  single centralised OIDC client (`ea1738f8-…`, tenant `nav.no` =
  `62366534-…`) authenticates every app on the domain. Prod answers the same
  way, for every host on the domain, including one that does not exist
  (measured 2026-10-05). So the `302` proves nothing about this app, and
  `scripts/deploy.sh` reports the ingress as unchecked rather than accepting
  it.
- **The group gate may not take part in that login.** The app's own
  registration — and with it `allowAllUsers: false` and the group — is not the
  client the domain logs in with. Moving the registration to `nav.no` removes
  the tenant mismatch that answered `AADSTS500213` in dev; it does not make the
  app's registration the domain's client.

§2 states the premise this deployment rests on: **muninn has no in-app login
allowlist, so the sidecar group is the only thing deciding who may reach the
app at all.** Measured in dev: the tenants, the shared client, and that
`melosys-console-q2` hits the identical front door. Documented, not measured:
that SSO mode uses one client for the whole realm (`nais/wonderwall`,
`docs/architecture.md`). **Inferred, and NOT verified**: whether the group
gates that domain.

**The test that settles it** costs one login: have someone with a `nav.no`
account who is **not** a member of the group open the app and see whether they
reach it. If they do, the group is not the gate on this domain, and either the
ingress moves to `intern.nav.no` or muninn gets an in-app check on the
`groups` claim.

## 5. Admin identities — a namespace secret, not a variable

Value: **none in this repo.** `MUNINN_ADMIN_IDENTS` comes from the nais secret
named by `admin_secret` in `nais/vars.json`. See §10 for creating it.
Owner: **@navikt/teammelosys**

This used to be `admin_oids` in the vars file. It is the one *value* in this
repo that is about people rather than infrastructure — an `oid` is a **stable
personal identifier for a named human** in the directory — and this repo is
public, so it moved into a secret. Nothing else here changed: it is still a
comma-separated list, still matched case-insensitively, still a second axis on
top of the group in §2 (who is an operator) and never a second gate at the door.

⚠️ **Use `oid` values, not NAVidents.** A NAVident is re-issued when someone
leaves, so the newcomer who inherits it would resolve to `admin` on their first
login. `user_identities` is keyed on `oid` and refuses to adopt the account, but
this allowlist has no such protection. Role matching accepts either, so nothing
forces the safe choice — this line is the only thing that does.

The durable answer is not a better-curated list: resolve the admin role from the
**`groups` claim** the manifest already requests, and then no personal
identifier exists in any deploy artifact, secret or otherwise. That is a change
in muninn, not here.

## 6. Cloud SQL, and a schema step with the actor named on every line

Owner: **@navikt/teammelosys**

The full runbook is `db-setup.md`, and it now records what happened the first
time this ran for real (2026-09-12). The short version: `db/init.sql` line 5 is
`CREATE EXTENSION IF NOT EXISTS vector`, creating an extension is privileged,
and muninn's entrypoint refuses rather than guessing. Ordered, with the actor on
each line because getting the actor wrong fails *silently*:

1. Declare the instance in the manifest and apply it.
2. `bun db/provision.ts --dry-run` — **as the app user.** Reports the resolved
   database and the schema state, writes nothing.
3. `bun db/provision.ts --yes` — **as the app user.** Applies `db/init.sql` and
   records the shipped migrations as baselined, in one command, from the image
   (muninn #486 — the pinned muninn ref must contain it).
4. *Only if step 3 reports a privilege error*: run `CREATE EXTENSION vector`
   once via the `navikt/kbs-guide` procedure, then repeat step 3. `init.sql`'s
   own `IF NOT EXISTS` then short-circuits before the privilege check.

**Step 4 was not needed here, and the old version of this section said it
always was.** Measured: the nais-provisioned app user is a member of
`cloudsqlsuperuser`, which may create extensions, so step 3 applied the whole
file — extension included — and exited 0. A *personal* IAM identity is in
`cloudsqliamuser` and is the one that likely cannot. Do not reset the `postgres`
password as a matter of routine.

**"As the app user" is a hard constraint.** Step 3 is two things in one command
— apply the consolidated schema, then mark every shipped migration applied —
and without the second half, migrations 006 onwards re-run over a schema that
already carries them and the pod crash-loops. But the actor matters just as
much as the command: if anything other than the app user runs it, that role owns
all 33 of `init.sql`'s tables and the pod gets *permission denied* at first
query, which reads as a code bug rather than a schema one. Verified after the
fact on the dev deployment: 33 tables, all owned by its app user.

That constraint is what decides *how* you run it. The app user's credentials are
in the nais-generated `google-sql-<app>` secret, which the team cannot read, so
they cannot be typed into a proxy session — and `kubectl debug` is unavailable
because creating pods is not granted either. A **Naisjob** is the route; it
needs the credentials secret, the SSL certificate secret, **and** a NetworkPolicy
that NAIS will not generate for it. `db-setup.md` has the manifest and the trap
to avoid.

The entrypoint attempts none of this. It refuses an unprovisioned *and* an
unbaselined database and prints remedies that are executable in the state that
prints them — which became true with muninn #486; before it, the remedy for an
empty database named `psql`, which the image does not ship and which no machine
can run against a private-IP instance.

Sequencing note: the instance does not exist until the manifest is applied, so
either deploy once expecting a crash-loop, or scale to zero replicas first.

Later deploys migrate on boot, a migration that adds a table included; see
`db-setup.md`, "A muninn ref that adds a table".

## 7. The model — decided, with one procurement question left

Owner: **@navikt/teammelosys** · Decision: **Team KI** (the region and model half is answered; moved to 3.8 Flash on `eu` in 2026-12)

There is no model credential in this repo at all. The pod authenticates to
**GCP Vertex AI** with its own workload-identity service account, so the ROS
line is about a *region* and a *model*, not about whose token it is.

**Measured 2026-08-28 and decided: Gemini 2.5 Flash in `europe-north1`, over the
OpenAI-compatible Vertex endpoint.** The path that this file used to describe —
`connector: "claude-sdk"` plus `CLAUDE_CODE_USE_VERTEX=1` — is **dropped**, and
not for a code reason: `europe-north1` carries **zero** Claude models, and every
Claude is reachable only through the `eu` multi-region endpoint at quota zero.
The full measurement is in the mimir plan `muninn-nav-vertex-models`.

**Changed 2026-12: Gemini 3.8 Flash on the `eu` multi-region.** Gemini 2.5
stops serving on Vertex on 2027-03-31, and nothing newer is reachable in
`europe-north1`. On 25 verified fag-quiz questions (2 runs each, blind-graded)
3.8 Flash answered 50 of 50 right against 35 for 2.5 Flash. `vertex_region` is
`eu` and `model` is `google/gemini-3.8-flash`; the block below shows the
original choice.

So `bots/melosys/config.json` reads:

```json
"connector": "openai-compat",
"model": "google/gemini-2.5-flash",
"baseUrl": "https://<region>-aiplatform.googleapis.com/v1/projects/<project>/locations/<region>/endpoints/openapi"
```

Three things about that are load-bearing:

- **The `google/` publisher prefix is required.** Vertex answers `400` without it.
- **The `baseUrl` is written by the deploy workflow**, from `gcp_project` and
  `vertex_region`, into the copy of the bot folder it overlays. It is checked in
  as `REPLACE_ME_vertex_baseurl` so that a removed or non-matching assign is
  caught by the placeholder grep instead of shipping a bot with no `baseUrl`.
  **Do not fill it in by hand** — see §8.
- **`thinkingMaxTokens: 16000` is not a thinking budget on this connector.** On
  `openai-compat` it is `max_tokens` for the whole response — Gemini's reasoning
  tokens and the answer share it. And `openai-compat` never inspects
  `finish_reason`: a response that exhausts the budget is returned as an
  ordinary answer, with nothing in the trace saying why it stopped. That is why
  acceptance asserts a *whole* answer rather than "a reply arrived".

**The Vertex AI API must be enabled in `gcp_project`**, once per project:
`gcloud services enable aiplatform.googleapis.com --project <gcp_project>`.
Name the project explicitly — gcloud's default project is often the dev one,
where the API is already on, and the command then succeeds without changing
prod. Without it the pod boots and serves `/chat`, and the first turn answers
`PERMISSION_DENIED` with a link to the API page (measured in prod 2026-10-05).
It takes a few minutes to propagate; no pod restart is needed.

What is still open, and it is procurement rather than engineering:

1. **Which GCP project owns the Vertex quota**, and is pay-as-you-go enough?
2. **Does the pod's own workload-identity SA need `roles/aiplatform.user` on
   its own nais project, or on a separate team project that owns the quota?**
   nais documents `gcp.permissions` as being for resources *not* provisioned
   through nais. Unverified — a question for nais/Team KI.

The `eu` multi-region is now the production location. Team Melosys decided on
2026-12-10 to use it for models newer than 2.5, as the KI platform does itself,
and updated the TryggNok draft (threats 14 and 15). The question to Team KI,
whether `eu` is approved for prod with internal data, can still be sent for
confirmation. Nothing here hardcodes one of the two Vertex host shapes.

## 8. Egress, and the texas annotation

Values: `gcp_project`, `vertex_region`. **There is no `vertex_host` to supply** —
the egress host is derived by the deploy workflow from those two and passed to
`nais/deploy` as a `VAR`. Do not add the key back: left in as a `REPLACE_ME` the
first run hard-fails on it, and filled in by hand the computed `VAR` silently
overrides it — which is the duplicate-value failure the derivation exists to
remove, rebuilt.
Owner: **@navikt/teammelosys**

nais egress is default-deny, so every external host is enumerated. Four notes:

- The model host is the only entry in `accessPolicy.outbound.external` today,
  and it is **computed, not maintained**. Vertex has two host shapes —
  `<region>-aiplatform.googleapis.com` for a region,
  `aiplatform.<mr>.rep.googleapis.com` for a multi-region — and the workflow
  applies muninn's own rule (a hyphen in the location means the first form).
  A hardcoded copy of one shape is an allowlist naming a host nothing dials the
  day the other is needed, which is not hypothetical: `eu` is where every Claude
  lives. Whether Vertex traffic needs an egress entry at all, or routes over
  Google-private paths, is **unverified** — a question for nais/Team KI rather
  than something to assume. Listing it costs nothing and fails closed.
- **The credential hop is not in that list, deliberately.** Application Default
  Credentials are fetched from `http://metadata.google.internal/computeMetadata/v1/…`
  on a 700 ms budget. The assumption is that GKE metadata is node-local and
  therefore outside `accessPolicy` altogether. Write it down rather than
  rediscover it: the fallback when that fetch fails is the **`gcloud` CLI**,
  which this image does not carry (`build/Dockerfile.nais` installs neither the
  Claude CLI nor the Google Cloud SDK), so the
  failure surfaces as an error message telling an operator to run
  `gcloud auth application-default login` — nonsense inside a pod, and pointing
  away from the real cause.
- `texas.nais.io/enabled: "true"` is already set. Without it
  `NAIS_TOKEN_INTROSPECTION_ENDPOINT` is never injected and muninn's boot assert
  fires — a refusal, not a crash, but the pod does not start.
- The embedding model is **baked into the image** (always, in `build/Dockerfile.nais`), so it
  needs no runtime egress host. That is deliberate: `warmupEmbeddings()` catches
  its own failure, so a pod that cannot reach the model host looks healthy while
  every memory search silently returns nothing. The requirement moves to the
  *builder*, which needs egress to huggingface.co at build time.

## 9. The registry and the deploy identity

Values: the team's GAR access, and `MUNINN_REPO` in `.github/workflows/deploy.yml`.
Owner: **@navikt/teammelosys**

The push is wired: `nais/docker-build-push@v0` does the `nais/login`, names the
image and pushes it, and `nais/deploy/actions/deploy@v2` applies the manifest.
Two things still have to exist outside this repo.

- **The team's registry and deploy identity.** `melosys-console`'s precedent is
  `europe-north1-docker.pkg.dev/nais-management-233d/<team>`; the action derives
  that path itself from the `team` input, which the workflow reads out of
  `vars.json` rather than hardcoding — a hardcoded copy beside the file's own
  `team` value would push to one team's GAR and label the app with another.
  Nothing here needs a token: the workflow declares `id-token: write` at
  **workflow** level and `nais/login` federates. ⚠️ That is also why there is
  no by-hand deploy anywhere in this repo, including step zero: this identity
  exists **inside a workflow run** and a human at a laptop cannot present it.

  Note the **image is named after this repo**, lowercased — the repo is
  `navikt/melosys-muninn`, so it is `…/<team>/melosys-muninn`, not
  `…/<team>/muninn`. Step zero's echo image lands in the same repo-named path
  and is told apart by its `echo-<sha>` tag.

- **`MUNINN_REPO`** — the `owner/repo` slug of PUBLIC muninn. It is still a
  placeholder, and the workflow refuses on it before it queries anything.

  The dispatch input accepts **a tag that exists upstream, or a 40-character
  commit SHA**, and the two arms are checked differently — worth knowing,
  because only one of them consults the remote. The workflow fetches the ref
  list once and compares exact fields: a value matching `refs/heads/<it>` is
  refused as a branch, and a TAG is accepted only if `refs/tags/<it>` is
  actually there. A **SHA is accepted on SHAPE alone** (40 hex, either case) —
  nothing can ask a remote whether an arbitrary commit exists without fetching
  it, so a typo'd SHA passes this step and fails inside `actions/checkout`.
  A branch, a `refs/heads/…` spelling, a glob and a short SHA are all refused.

  Measured 2026-08-29: public muninn carries **no tags at all**, so until
  someone tags it, a commit SHA is the only value the first deploy can be
  given — which is also why the SHA arm accepts upper case.

Two properties of that pipeline worth knowing before someone "simplifies" them:

1. **The image is asserted AFTER it is pushed, and the asserted digest is the
   one deployed.** The action is called once, with `build/Dockerfile.nais`. The
   workflow pulls the pushed `@sha256:` reference back, runs the assertions
   and the Trivy scan against it, and deploys that reference. A bad image can
   therefore reach GAR, but not the cluster. The previous shape asserted a
   separate non-pushed build first, and nothing tied that build to the pushed
   one. `docs/runtime-image.md` lists the checks.
2. **A deploy names the muninn commit it shipped.** The dispatched ref is
   resolved to a SHA right after the checkout, and that SHA becomes both a GAR
   tag (`muninn-<sha>`) and the pod's `MUNINN_REF`. The deployed `Application`'s
   `image` field is *not* the place to read it: the action's default date-sha tag
   outranks a custom one (priority 9002 vs 9001), so that field names the
   date-sha.

## 10. The `MUNINN_ADMIN_IDENTS` secret

Value: a Kubernetes secret **in the `prod-gcp` cluster**, in the namespace, named by `admin_secret` in
`nais/vars.json` (`melosys-muninn` — **the app name**, which is the
team's existing pattern: `melosys-console-q2` mounts a secret of its own name),
carrying **one key, spelled exactly `MUNINN_ADMIN_IDENTS`**, whose value is the
comma-separated oid list from §5.
Owner: **@navikt/teammelosys**

An earlier revision named it `<app>-admin-idents`, on the theory
that nais reserves the app name for its own generated secrets. It does not —
those are prefixed (`azure-melosys-muninn-…`) — and a second naming
convention for one team is a cost with no benefit. One secret per app, keys
inside.

This is the only prerequisite that is a *cluster action rather than a value*,
and it exists because the repo is public (§5). `nais/app.yaml` mounts it with

```yaml
envFrom:
  - secret: {{ admin_secret }}
```

Three things about it, each of which has a distinct failure:

- **The environment is not free either.** NAV has `prod-gcp` **and**
  `prod-fss` (and the same pair in dev), NAIS Console offers all of them, and
  secrets do not cross clusters. A secret created in the wrong one with a
  perfect name and a perfect key is invisible to this pod, which fails exactly
  as if it did not exist — `CreateContainerConfigError`, no application log.
  Measured 2026-09-12 with `dev-fss`, and it cost a deploy cycle. The dev
  secret does not follow the app to `prod-gcp`; create it there.
- **The key name is not free.** `envFrom` injects a secret's keys verbatim as
  environment variables, so a key called `admin_oids` or `ADMIN_IDENTS` produces
  a pod with no `MUNINN_ADMIN_IDENTS` at all.
- **The two half-done states fail differently, and telling them apart is the
  difference between looking at the cluster and looking at the code.** An
  **absent** secret never reaches muninn: the kubelet reports
  `CreateContainerConfigError` and there is no application log. A secret that
  exists with a wrong or empty key does reach muninn, and its boot assert
  refuses to start with a message naming the variable — `MUNINN_AUTH="entra"`
  requires a non-empty list, because in that mode it *is* the role source.
- **An empty list is not a safe default.** It does not mean "no admins"
  in a useful sense; it means the boot refuses. Set it to at least one oid.

It gates the **first deploy**, not the push: publishing the repo needs only the
file half of this change (`admin_oids` gone, `envFrom` in).

**A second key, `WIKI_ANSWER_GROUPS`** (optional, from muninn #662): the team
roster for answer cards, as `fag=IDENT,IDENT;utvikler=IDENT,…` with NAV idents
(not oids). A `<Question>` addressed to `fag` asks every member, and each answer
shows its author's groups. It lives in this secret for the same reason as the
admin list: a roster of NAV idents is personopplysninger, and the repo is
public. Missing, the pod runs without groups; a malformed entry is dropped with
a boot warning that names its position, never an ident. Add or change it in
NAIS Console (team `teammelosys`, `prod-gcp`, secret `melosys-muninn`, the same
place as `MUNINN_ADMIN_IDENTS`): team members cannot read secrets with
`kubectl` (`container.secrets.get` is not granted, measured 2026-10-08). Then
run `make deploy`: `envFrom` is read at container start. The pod logs
`Answer groups: fag (N members), utvikler (N members)`.

---

## Felles-wiki (prototype)

Not a prerequisite for the pod: without it, chat works and the wiki is absent.

**What it is.** A read-only wiki at
`https://melosys-muninn.ansatt.nav.no/wiki?wiki=melosys-felles`. One
curator copies pages into the private GCS bucket `felles_wiki_bucket`
(`nais/vars.json`); the pod mirrors the bucket into `/tmp/wikis/melosys-felles`
every ~2 minutes and serves that copy to every team member who can reach the
pod. `nais/app.yaml` declares the bucket, the four `WIKI_*` variables and the
`storage.googleapis.com` egress entry, and explains each. The deployed muninn
ref must contain muninn #615 (the read-only wiki slice under
`MUNINN_PROFILE=nais`) and #616 (`WIKI_BUCKET_MIRRORS` and
`WIKI_BUCKET_MIRROR_PROJECT_NUMBER`); an older ref ignores the variables.

**This repo never holds page content.** It is public. Page names, page text and
exports stay in the curator's local wiki folder and the bucket; the repo holds
the bucket's name and the owning project's number, and nothing else.

### Publishing

`scripts/publiser-felles-wiki.ts` is the only automated check between a page and
every team member, so it refuses rather than warns:

- **Paths** follow the mirror's own rules: `.md`, `.mdx`, `.html`, a root
  `.wiki-reader.json` and a root `.work-map.json`, the quiz bank files in a
  root `.quiz/` (below), and the data files a published page names, with each
  diagram's HTML sibling (below); otherwise no
  hidden segments, `..`, backslashes, control or
  bidi characters, or segments over 211 bytes. It also refuses the wildcard
  characters `[ ] * ?`, a name ending in `#<digits>` (gcloud reads it as an
  object generation), symlinks, and a name that collides under lowercase + NFC
  with a different live object anywhere in the bucket. Images and extracts
  (`.tsv`, a bare `.json`, `.xlsx`, `.txt`) are never published; a page that shows
  local images gets a warning, because the images will not appear.
- **Data files**: a page goes up with the `.csv`, `.sql`, `.yaml` and `.yml`
  files its `<Query csv= sql=>`, `<CaseBoard src=>` and `<DeltaTable src=>`
  name, and the archify `.architecture.json`, `.workflow.json`,
  `.lifecycle.json`, `.dataflow.json` and `.sequence.json` files its
  `<Diagram src=>` and `<Steps src=>` name, wherever they sit under the wiki root. Each diagram file goes up with the
  HTML file the reader draws it from: the same path with the archify suffix
  replaced by `.html`. That HTML file is checked as a page (2 MB) and gets no
  address of its own; when it is missing, the page gets a warning, because the
  reader then shows the diagram as text. An `<Embed src=>` is not a data file:
  give an embedded HTML file on its own. The script finds at least the
  files muninn's reader reads, and sometimes more; every file it finds is
  checked like a page. A data file given on its own, with no page naming it,
  is refused, and a data file is uploaded only when at least one page naming it
  passed every check and was uploaded in the same run. With `--tillat-ident`,
  a NAVident or an e-mail address in a data file is a warning, as in a page,
  and the file is uploaded byte for byte with no column dropped. Without the
  flag, when every hit in a CSV is a NAVident, each column
  with a hit is dropped from the uploaded copy, the script prints the dropped
  columns per file, and the copy is scanned again; the local file is not
  changed. Only a well-formed, comma-separated, rectangular CSV is cleaned;
  the script refuses the file instead when any of these holds:
  - a quote is never closed, or text follows a closing quote before the next
    comma or line end (`"a";"b"`, `"x"y`);
  - an unquoted header cell contains a semicolon or a tab;
  - the header has fewer than two columns;
  - a non-blank record has a different number of columns than the header;
  - no column would be left after the drop;
  - the copy grows past 1 MB.

  The header is the first record that is not a blank line. Blank lines are
  allowed anywhere and kept. A semicolon or tab inside a data row does not
  refuse the file. A file with no NAVident is uploaded unchanged. Without the
  flag, a NAVident in a `.sql` or `.yaml` and an e-mail address in any data
  file are refused. An identity number, a D- or H-number or an organisation
  number is refused in every data file, before any column is dropped, also
  with the flag.
- **The quiz bank** (plan muninn-fag-quiz): `.quiz/<name>.md` at the root,
  one level deep, ending in lowercase `.md`, the shape muninn's mirror admits
  (muninn #984). Anything else under `.quiz/` is refused with the reason, and
  so is a `.quiz/` further down the tree. A bank file is scanned like a page
  (file name, the page size limit, encoding and content, with `--tillat-ident`
  as for a page), but it is not a page: `signal: none` does not refuse it, it
  names no data files (a `<Query csv=>` in it is text), and it gets no image
  warning and no reader address. `--status` follows a bank file in the bucket
  like a page: one deleted locally is `mangler-lokalt` until `--fjern` removes
  it.
- **The areas map** (root `.work-map.json`, the page size limit) must be a
  JSON object with `kind: "areas"`, the only map the pod reads from the
  bucket; a work or themes map is refused, and so is one that starts with a
  UTF-8 byte order mark, which the pod's `JSON.parse` cannot read. Its
  `version` must equal muninn's `AREAS_MAP_VERSION`, and every other
  top-level field of muninn's `areasMapSchema` must have its type: `runAtMs` a
  finite number; `windows` an object with finite numbers `logDays` and
  `jiraDays`; `workWiki` an object with a string `name` and a finite number
  `runAtMs`; `snapshotAt` `null` or a UTC time `YYYY-MM-DDTHH:MM:SSZ`;
  `areas`, `wholeWiki` and `warnings` arrays; `pageJira` an object. The pod
  shows no areas for a map its schema refuses. What is inside `areas`,
  `wholeWiki`, `pageJira` and `warnings` is not checked here; the schema in the
  pod is still the full check. It must also carry `"aliasert": true`: only the
  aliased copy from the fag wiki publishing may go up, never the map built on
  the laptop, because the scanner cannot find people's names. A map refused
  on any of these is not scanned, and `--tillat-ident` does not lift them. It is
  scanned twice under the content rules below. Decoded: every key, string and
  number on its own, so a `\u0040` escape hides nothing, with a line break
  inside one value read as a space, as the page shows it; a hit is reported by
  its JSON path (`areas[0].issues[3].summary`). Raw: the text that is
  uploaded, with each escape read as the character it stands for (`\n` as a
  space, so line numbers hold and the `n` is never read as part of an e-mail
  address), so a duplicate key (`JSON.parse` keeps the last), a number with an
  exponent and digits split over two values are seen too; a hit is reported by
  line. `--tillat-ident` works as in a page. The file is uploaded byte for
  byte. `--status` and `--synk` follow it like `.wiki-reader.json`.
- **The effort file** (root `.efforts.json`, plan muninn-wiki-rail-tabs,
  «Efforts on the pod»): muninn's work map and earlier list with the prose
  taken out, which gives the pod its effort rail. A page run, `--synk` and an
  upload by name never put it or an areas map into a bucket that holds the
  other; `--fjern` of a page still rewrites an effort file that is already
  there. A bucket can still hold both (an older publish, an upload by hand).
  The pod's listing then carries the areas map when muninn can read it:
  muninn's `effortsListingField` (`src/wiki/work-map/listing.ts`) returns the
  areas map's marker whenever `.work-map.json` passes muninn's whole
  `areasMapSchema`, and reads `.efforts.json` otherwise. This script checks
  only the map's top level, so a map it uploaded can fail that schema, and the
  pod then shows the effort rail. Which file to remove depends on which rail the pod
  should show. The refusal names the remedy for the file the run was trying
  to upload: in a page run that names `.work-map.json`, the map is refused with
  «fjern den først med --fjern .efforts.json»; an upload of `.efforts.json` by
  name is refused with «fjern områdekartet først med --fjern .work-map.json». Pick by intent,
  not by which refusal you saw. To keep the effort rail, remove the areas map:

  ```bash
  bun scripts/publiser-felles-wiki.ts --fjern --bucket <bucket> -- .work-map.json
  ```

  To keep the areas map, remove the effort file:

  ```bash
  bun scripts/publiser-felles-wiki.ts --fjern --bucket <bucket> -- .efforts.json
  ```

  Both ask before deleting (`--ja` answers yes). Until one is removed, a page
  run and `--synk` refuse the effort file (`Innsatsfila: avvist — bøtta har et
  områdekart …`), and `--status` reports it as `avvist`; the pages still go.

  The uploaded bytes are built from the local file in seven steps, as a
  CSV's bytes are when its NAVident columns are dropped: (1) parse it against
  version 1, strictly (an unknown key anywhere, a state, role or source
  outside muninn's lists, an id that is no effort id, a day that is no
  calendar day, a `runAtMs` that is no finite number or another version
  refuses it); (2) keep the pages that are in the bucket after the run,
  compared in NFC and written as the bucket names them, but never a page whose
  own name has a scanner hit; (3) in a run that did not name the file, leave
  out an effort the bucket's copy does not have and give a renamed one the
  copy's name; (4) drop a tree edge that leaves its effort, or move it up to
  the nearest page still in it; (5) drop an effort with no page left, a
  parent that names nothing in the file and an edges record that is empty
  or names no earlier effort; (6) check
  the result against what steps 2 to 5 promise; (7) scan it as the areas map
  is scanned, and check every effort, earlier-effort, parent and edges-record
  id for a NAVident in either case (an id is lower case, which the scanner's
  own NAVident rule, an uppercase letter, never matches). A hit always
  refuses it: `--tillat-ident` does not apply. The
  steps are tested against a copy of muninn's
  `src/wiki/work-map/efforts-file.cases.json`. A missing or refused effort
  file never stops a page, and nothing is uploaded for it. In a run that
  uploads a page, and in `--synk`, a line says why, with no value from the
  file: the root has no `.efforts.json` while the bucket has one; the file
  was refused, with the step and the reason; the bucket's copy could not be
  fetched or read, with the upload by name as the next try; the bucket holds
  an areas map; or the bucket has none, with the upload by name as the first
  one. No line is printed when
  neither the root nor the bucket has the file, and a page run that uploads
  no page prints nothing about it.

  **The first upload is by name**, and so is accepting a new effort or a new
  name:

  ```bash
  bun scripts/publiser-felles-wiki.ts --dry-run --bucket <bucket> -- <wiki-root> .efforts.json
  ```

  lists the bucket (so it needs `gcloud`), fetches the
  bucket's copy when there is one, and prints every effort and earlier effort
  as the file would hold them, marking each one the copy lacks (`[ny]`) or has
  under another name (`[nytt navn; i bøtta: «…»]`). Without `--dry-run` it
  prints the same list and asks before it uploads; `--ja` answers yes. A file
  equal to the copy is not uploaded. The file is named alone, never with a
  page.

  **After that it follows the pages.** A run that uploads at least one page,
  and `--synk`, build it for the bucket's pages after the run and upload it
  last when the bucket already has a copy, only when its bytes differ from
  it. A failed upload is one line, `Innsatsfila: opplastingen feilet (exit N):
  … — --status viser om den er endret.`, and does not change the exit code.
  Such a run holds back what the copy does not have (D39): the efforts and
  names a named upload would add are the **names that wait**, and the run
  prints how many there are and the named command that sends them, with the
  bucket the run used (`Innsatsfila: N navn venter på en opplasting ved
  navn: …`). A dry run of pages does not contact the bucket; when the
  root has an `.efforts.json`, it only says that the file follows at the real
  run if the bucket has one. `--synk --dry-run` lists the bucket and says
  `vil laste opp gs://<bucket>/.efforts.json (innsatsfila)` when the file
  differs. `--status` builds the file as `--synk` would, for the pages in the
  bucket after the uploads the sync would make, and reports it under its own
  JSON key, `innsatsfil` (`tilstand`: `uendret`, `endret`, `avvist`,
  `mangler-lokalt` or `ikke-lest`; `ventendeNavn`; `grunn`), never as a row in
  `sider`, and `null` when the bucket has no effort file. The text form prints
  an `INNSATSFIL` line, a `Synk de endrede med:` command that names the bucket
  (`--bucket`) whenever the bucket holds the effort file, wherever the bucket
  came from, and `Send navnene som venter, med:` when names wait.
- **Size**: over 2 MB for a page, or 1 MB for a data file, the mirror skips the
  object, so the script refuses it.
- **Encoding**: a UTF-16 or UTF-32 file (a byte-order mark or NUL bytes) is
  refused; the mirror and the reader expect UTF-8, and the checks below cannot
  read it.
- **Content and file name**: national identity numbers, D-numbers and H-numbers
  (both check digits and a plausible date), organisation numbers (check digit in
  a data-like context), e-mail addresses and NAVidents (an uppercase letter and
  six digits). The text is normalised first — NFKC, HTML entities, zero-width
  characters, non-breaking spaces, Hangul fillers — and digit groups split by
  table cells, aligned columns, HTML cells (also one per line) or formatting
  are joined before the check-digit test. `--tillat-ident` lets
  e-mail addresses and NAVidents through; an identity number has no override.

  A CSV data file joins digits the same way, across commas and empty cells
  too, except across a cell that cannot hold part of a number. In each record
  with at least two cells, such a cell (ignoring surrounding blanks) is:
  - a decimal number with fewer than 11 digits and a fraction that is not all
    zeros (`1.2`, `-3.5`, or `"1,2"` in quotes);
  - an ISO date `YYYY-MM-DD` with a valid month and day, optionally followed
    by `T` or a space and `HH:MM`, `:SS`, fractional seconds, and `Z`, `±HH`
    or `±HH:MM`.

  A number whose fraction is all zeros (`12345.0`, `345.00`) scans as it is,
  zeros included. Everything else scans as in a page: empty cells, `-`, text,
  quoted and multi-line cells, HTML in cells, line numbers, and NAVidents,
  e-mail addresses and organisation numbers. A CSV with an unquoted
  semicolon or tab in any cell of any row, a CSV that cannot be parsed, and
  `.sql` and `.yaml` files are scanned like a page.
- **Culled pages**: `signal: none` in the frontmatter, or
  `<meta name="wiki-signal" content="none">` in an `.html` page.

Values are printed masked to their last two characters. A path with any hit,
including one `--tillat-ident` lets through, is printed only in masked form, on
every line: the upload line, the page URL, and gcloud's own error message. The upload sends the scanned bytes on stdin
(`gcloud storage cp -`), so the file is read once and a local path is never
handed to `gcloud`. Every approved file is tried even if one upload fails.
Run it with `--dry-run` first; a dry run does not contact the bucket, so the
collision check runs only on a real publish:

```bash
bun scripts/publiser-felles-wiki.ts --dry-run <wiki-root> <relPath>...
bun scripts/publiser-felles-wiki.ts <wiki-root> <relPath>...
```

| Exit code | Meaning |
|---|---|
| 0 | Everything was published (or would be, in a dry run). |
| 1 | At least one file was refused by the checks, or a deletion was not confirmed. The others were published. |
| 2 | Wrong usage or environment — no bucket, no `gcloud`, the bucket could not be listed or the listing had an unexpected shape. Nothing was done. |
| 3 | At least one upload or deletion failed. The others went through; run again for the failed ones. |

The scanner is a floor, not a review: it does not know a name from a word.

### Retracting a page

```bash
bun scripts/publiser-felles-wiki.ts --fjern --dry-run <relPath>...
bun scripts/publiser-felles-wiki.ts --fjern <relPath>...        # asks before deleting
bun scripts/publiser-felles-wiki.ts --fjern --ja <relPath>...   # no question
```

`<relPath>` is the object name in the bucket, the same path the page was
published under. `--fjern` deletes only the objects you name: list the page's
data files and each diagram's HTML file too, or they stay in the bucket. The script prints what it will delete (`vil slette …`) before
it asks, and `sletter …` only once you confirm. The bucket has no soft delete, so a deleted object is gone; the
curator's local folder is the copy of record. The pod drops the page on its next
poll, about 2 minutes later. If a page carried personal data, retract it first,
then fix the local copy, then check the URL returns no page.

When the bucket holds an `.efforts.json`, `--fjern` updates it after its
deletes: it lists the bucket, fetches the copy, takes out the pages that were
deleted (compared in NFC), runs steps 4 to 7, and uploads the result when it
differs. It deletes the file only when no effort and no earlier effort is
left; a file with earlier efforts and no effort is uploaded, not deleted. A
run that deletes nothing, or that deletes `.efforts.json` itself, does not
touch it. When the listing succeeds, a bucket with no copy (the fag wiki's)
gets no line at all; a copy that does not parse is left as it is, with one
line. These lines start with `Innsatsfila:`, come after the `Oppsummering:`
line and never change the exit code. When the step fails, the line says what
failed and promises nothing: after a failed listing or fetch, that it was not
checked whether the file still names the deleted pages; after a refusal in
step 6 or 7 or a failed upload, that the file «kan fortsatt nevne» (may still
name) them. Each of these lines ends with two full commands: a sync from the
wiki root the bucket is published from, and, if that sync refuses the file,
an upload by name:

```text
bun scripts/publiser-felles-wiki.ts --synk --bucket <bucket> -- /sti/til/wiki-roten
bun scripts/publiser-felles-wiki.ts --bucket <bucket> -- /sti/til/wiki-roten .efforts.json
```

The script prints the bucket the run used and `/sti/til/wiki-roten`, a path
that does not exist, so a pasted line fails before `gcloud` until the path is
replaced with the root. Run the sync from that wiki's root only: a `--synk`
from another wiki's root with its own `.efforts.json` builds the file from
that wiki's efforts, whose pages are not in the bucket, and replaces the
bucket's effort file with an empty one. When nothing is left but the delete
of the file fails,
the line says so and ends `Finnes den fortsatt, slett den med:` and the
full `--fjern` command for `.efforts.json`, with the bucket the run used.
A dry run says nothing about the file.

**The way back**:

```bash
bun scripts/publiser-felles-wiki.ts --fjern --bucket <bucket> -- .efforts.json
```

deletes the file as any object (it asks first; `--ja` answers yes), and the
pod's listing then carries no effort-file marker, so the pod shows the rail it
shows without the file.

### Operator steps, in order

1. **Deploy a muninn ref with both #615 and #616.** Both are merged: dispatch
   `deploy` with the full 40-character SHA of a muninn `main` commit at or
   after `b23792b5` (the #616 merge). An older ref ignores the variables. The
   deploy creates the bucket.
2. **Check that the bucket is ours before publishing anything.** The name is
   public in this repo, and bucket names are global:

   ```bash
   kubectl get storagebucket melosys-felles-wiki -n teammelosys   # READY True, UpToDate
   gcloud storage buckets describe gs://melosys-felles-wiki --raw --format='value(projectNumber)'
   ```

   The number must equal `felles_wiki_project_number` in `nais/vars.json`.
   The mirror checks the same thing and refuses a bucket owned by another
   project, but nothing stops the curator's own upload going to it.
3. **Prove write access with a real publish of a harmless page** (not a dry
   run), then retract it:

   ```bash
   mkdir -p /tmp/felles-wiki-test && printf '# Test\n' > /tmp/felles-wiki-test/test-side.md
   bun scripts/publiser-felles-wiki.ts /tmp/felles-wiki-test test-side.md
   bun scripts/publiser-felles-wiki.ts --fjern --ja test-side.md
   ```

   A project owner or editor has write through the project's default legacy
   bucket bindings. nais binds only the app's service account
   (`storage.objectUser`, `storage.objectViewer`, `storage.bucketViewer`), and
   the team's custom role has neither `storage.objects.*` nor `setIamPolicy`.
   A team member without owner or editor gets write from an owner or editor,
   on this bucket only:

   ```bash
   gcloud storage buckets add-iam-policy-binding gs://melosys-felles-wiki \
     --member=user:<curator e-mail> --role=roles/storage.objectUser
   ```

   naiserator writes one IAMPolicyMember per binding it owns, not the bucket's
   whole policy, so a manual binding is not reconciled away. Do not write the
   curator's address into this repo.
4. **Verify the mirror.** It logs through muninn's console sink; parse-time
   refusals use the `WIKI_BUCKET_MIRRORS` spelling, so match both:

   ```bash
   kubectl logs -n teammelosys deploy/melosys-muninn | grep -iE "bucket[ _]mirror"
   ```

   Expect `Wiki bucket mirrors started: 2, every 120000 ms …` (2 with the
   fag wiki below), then
   `Wiki bucket mirror gs://… → /tmp/wikis/melosys-felles ready (…)` and, after a
   publish, `… N downloaded, M deleted, L listed`. A `refused:` line names a
   configuration mismatch. A `poll failed (Nx), local copy kept` right after
   the first deploy is expected while the bucket or its IAM binding
   propagates; a `403` that persists past a few polls is not, and means the SA
   binding is missing. Then open the URL above.

**Only a new pod starts empty.** `/tmp` is an `emptyDir`, so a new pod — every
rollout, a reschedule — begins with no pages and the first poll
after boot fills the wiki again. A container restart inside the same pod keeps
the `emptyDir`, and the mirror adopts the files already there.

## Fag-wiki

A second read-only wiki, `melosys-fagwiki`, at
`https://melosys-muninn.ansatt.nav.no/wiki?wiki=melosys-fagwiki`. It works
like the felles wiki above, with two differences: its `<Question>` cards take
no answers (`WIKI_ANSWER_WIKIS` names only `melosys-felles`), and it opens in
muninn's default lens rather than the overview (`WIKI_DEFAULT_LENS` sets the
overview only for `melosys-felles`). It has its own private bucket
`fagwiki_bucket` (`nais/vars.json`), mirrored into `/tmp/wikis/melosys-fagwiki` as a second
entry in `WIKI_BUCKET_MIRRORS`, `WIKI_EXTRA` and `WIKI_READONLY_ROOTS`, and
pinned by the same `felles_wiki_project_number`, because both buckets are in
`gcp_project`. The same rule holds: this repo holds the bucket's name and
nothing else.

**The bot searches it.** `bots/melosys/.mcp.json` starts the fag wiki search
server (`build/wiki-sok.ts`) on `/tmp/wikis/melosys-fagwiki`, and the persona
tells the model to look there first, unless the question is about the code
itself (`yggdrasil.md`). Three entries in `nais/app.yaml` belong
to that:

- `WIKI_MODEL_ROOTS=/tmp/wikis/melosys-fagwiki`: the roots whose pages a bot's
  own tool may send to the model. The server serves its root only when the
  root is in both this list and `WIKI_READONLY_ROOTS`, so removing the entry
  switches the search off. The check of an answer (below) sends text from
  these pages to the bot's own model again, and reads this list too.
  muninn keeps its other model features off on the root and tells the wiki's
  readers that the bot may search it. The deploy
  step "WIKI_MODEL_ROOTS in app.yaml needs a muninn ref that reads it"
  refuses a ref whose `src/config.ts` does not name it (before muninn #938,
  `27d96a1a`). A bot running wiki-sok also needs muninn #939 (`829da60d` or
  later) for the `[Tool status]` line the persona answers; no step checks
  that, so pick the ref yourself.
- `WIKI_READER_BASE_URL="{{ ingress }}"`: the link base for the search
  results, because `/chat` shows only absolute links. It is set in `app.yaml`
  and never in `.mcp.json`; a deploy step refuses both a missing value and one
  in `.mcp.json`.
- `TRACING_CAPTURE_TOOL_OUTPUTS=false`: tool results, which are now wiki text,
  are not kept on trace spans in the database. The check below stores text from
  the places in the wiki that an answer was checked against.

**Answers are checked against it.** `answerSources` in
`bots/melosys/config.json` names the two tools that read the wiki. muninn checks
an answer in `/chat` that used no other tool and links to at least one page that
these tools returned text from in the same turn.

The check asks the bot's own model in up to two rounds:

1. The first round sends the question, the one before it, the claims of the
   answer, the names of the pages it links to, and the text the tools returned
   from those pages. Of a long answer it sends only the first claims.
2. The second sends the two questions again, and the claims that the first found
   support for, each with its place on the page. Without such claims there is no
   second round.

A round can be sent again when the model is busy or fails, or when its reply
cannot be read.

What is not checked:

- **An answer that also used a code tool or a Jira tool.** Such a tool that answered with an
  error of its own, such as an unknown repo, counts as used. A call that failed
  before the tool could answer does not count: the tool server did not reply, it
  replied with a protocol error, or there is no such tool.
- **An answer that failed,** or one to a prompt muninn wrote itself, such as a
  Jira draft.
- **Text that makes no claim to check:** headings, very short paragraphs, lines
  that only name sources, lines that only open a list, and a question with a
  longer answer under it.
- **Tables, code and boxes.** An answer with nothing else, such as only a table,
  gets no check.

muninn gives up two minutes after the answer came. When the first round is done
but the second is not, or gets no reply it can use, the marks from the first stay,
but none of them says that the page supports all of the claim. When the first
round is not done, or gets no reply it can use, the check has failed. It also
fails at once when too many answers wait for their check already. A check that is
running when the pod stops is lost, and its answer counts as not checked.

A line under the answer says how the check went. A claim that a page supports,
in full or in part, gets a number. `!` means that the page says something else,
and `?` that the check found no source. What has no mark is not checked.

Pressing a number or `!` shows the words on the page, beside the answer or, on a
narrow window, under the paragraph. That sends nothing to the server. A button
there opens the page itself at that place, with the words marked. While a page
stands open beside the chat, pressing another number opens that number's page.
When muninn cannot tell for certain where the words stand, as can happen when
the page has changed since the check, the page opens with no mark, and a line
says so. Opening a page is an ordinary read of the wiki, which muninn's audit trail
does not record.

The result is stored in `answer_source_checks`; see "Chat-text retention".

`/answer-checks` shows an admin how many answers were checked, left out or
failed, and the red marks (the page says something else), for the last 7, 14 or
30 days. It lists at most the 300 newest red marks, each with the claim, the
page's words, title and heading, the bot and the time, but not who asked. The
admin can open the question, the one before it and the answer behind it. muninn's
audit trail records who opened which answer and whose it was, but not an admin
who opens an answer to their own question. For the list it records only who read
it. Each is recorded at most once per five minutes for the same reader and the
same answer or list.

An older muninn ref ignores the setting: `deploy.yml` and `scripts/deploy.sh`
warn and go on. `drift.md` says how to switch the check off, and what is left
then.

**Its first page has a box to ask in.** `startPage` in the same file gives that
box its text and its four example questions, which the empty chat shows as
buttons too.

While a person types, the browser sends the text in the box to muninn, which
searches the pages in `folders`. The search uses no model, and muninn does not
log or store the text. A text in which the browser finds a fødselsnummer stays
there, and the server refuses one it finds. Neither finds every way of writing
one: a date and five digits with a word between them are sent. When somebody
types slowly, the first digits have been sent before the number is whole.

The question goes to the bot only when they send it, as a new conversation of
their own. The name of that conversation is the time, «fra wikien» and a few
random letters, with no word of the question.

Its `openNote` is the words of a note that waits for fag. The answer group `fag`,
and nobody else, sees on the first page which pages have one, and how many quiz
answers wait for them. Everybody sees there which pages are new or changed.

`startPage` also decides where the front page (`/`) sends the role `user`: to the
fag wiki, by name. Without it they are sent to a plain `/wiki`. An admin gets the
dashboard at `/` either way. A plain `/wiki` opens the wiki that browser last
opened by name (`?wiki=` in the address), and the first one in `WIKI_EXTRA`, the
fag wiki, when there is none.

An older muninn ref ignores `startPage`: the first page has no box and no list
beside it, `/` leads to a plain `/wiki`, and the empty chat has no example
questions. The same two places warn.

**The fag quiz.** `WIKI_QUIZ_BANKS=melosys-fagwiki=/tmp/wikis/melosys-fagwiki/.quiz`
serves the quiz bank for the fag wiki: the `.quiz/` folder the fag publisher
uploads to the bucket and the mirror copies beside the pages. muninn admits a
bank inside a wiki root only as a dot-folder directly below a
`WIKI_BUCKET_MIRRORS` root, its own wiki scan skips dot folders, and so do
`fagwiki_sok` and `fagwiki_les` (`build/wiki-sok-quiz.test.ts`), so the bank's
unconfirmed answers never become a page or model input. The verdicts the quiz
stores are deleted by the answer retention sweep with the same two variables
as the answers, `WIKI_ANSWER_RETENTION_DAYS=30` and
`WIKI_ANSWER_UNEXPORTED_DAYS=90`, which is what the bank's TryggNok paragraph
promises; `scripts/deploy-quiz-vakt.test.ts` fails while the bank is set and
those two are not exactly 30 and 90, or the bank is not `.quiz` directly
below a mirrored root under the name `WIKI_EXTRA` gives that root. The deploy
step "WIKI_QUIZ_BANKS in app.yaml needs a muninn ref carrying #988" refuses a
ref that does not contain muninn #988 (`21430d66`, the verdict save protocol;
#984–#986 precede it). It fetches the checkout's commit history (commits
only) to tell, and refuses when the fetch or the comparison fails.

Memory extraction stays off for every Entra session (muninn's
`extractionsForcedOff`), so a search answer never becomes a shared memory; no
setting is needed for that. What the search process inherits and what it is
blanked from is in `bot-folder-notes.md` §4.

Real pages are published through huginn-nav's `scripts/wiki/publiser-fagwiki.sh`,
which calls `scripts/publiser-felles-wiki.ts --bucket melosys-fagwiki`, so
every page passes the checks under "Publishing" above. Run it with its dry run
first. Only the write proof in step 5 below calls the script directly.

### Operator steps for the fag wiki, in order

1. **The name was free** on 2026-12-06 (an anonymous
   `GET https://storage.googleapis.com/melosys-fagwiki` answered 404). Check
   again right before the first deploy; if it is taken, pick another name in
   `vars.json` before nais tries to create it.
2. **Deploy.** The deploy creates the bucket. Note the pod's memory use before
   and after: the pod now holds two mirrored wikis.
3. **Check that the bucket is ours:**

   ```bash
   kubectl get storagebucket melosys-fagwiki -n teammelosys   # READY True, UpToDate
   gcloud storage buckets describe gs://melosys-fagwiki --raw --format='value(projectNumber)'
   ```

   The number must equal `felles_wiki_project_number`.
4. **Give the curator write access on this bucket only**, unless the curator
   is a project owner or editor. An owner or editor runs it (step 3 of the
   felles-wiki steps says why):

   ```bash
   gcloud storage buckets add-iam-policy-binding gs://melosys-fagwiki \
     --member=user:<curator e-mail> --role=roles/storage.objectUser
   ```

5. **Prove the write with a harmless page, then remove it:**

   ```bash
   mkdir -p /tmp/fagwiki-test && printf '# Test\n' > /tmp/fagwiki-test/test-side.md
   bun scripts/publiser-felles-wiki.ts --bucket melosys-fagwiki /tmp/fagwiki-test test-side.md
   bun scripts/publiser-felles-wiki.ts --bucket melosys-fagwiki --fjern --ja test-side.md
   ```

   The addresses the script prints always name `melosys-felles`, also under
   `--bucket`. Before the `--fjern` line, check the page at
   `https://melosys-muninn.ansatt.nav.no/wiki?wiki=melosys-fagwiki&relPath=test-side.md`
   instead (the host is `ingress` in `nais/vars.json`).

6. **Verify the mirror** with the same command as step 4 of the felles-wiki
   steps:

   ```bash
   kubectl logs -n teammelosys deploy/melosys-muninn | grep -iE "bucket[ _]mirror"
   ```

   Expect `Wiki bucket mirrors started: 2, …` and
   `Wiki bucket mirror gs://melosys-fagwiki/… → /tmp/wikis/melosys-fagwiki ready (…)`.

---

## Not prerequisites, but decided

- **prod-gcp, since 2026-10.** v1 ran in dev-gcp as `melosys-muninn-q2`.
  Each chat message is deleted after 90 days; see "Chat-text retention" below.
- **Three tool servers: the fag wiki search, the code tools and the Jira
  search.** No huginn on nais, so the bot's sources are the fag wiki above, the
  public repos melosys-yggdrasil indexes and the issues in melosys-jira-sok, and
  its persona says so. See `bot-folder-notes.md` §4, `yggdrasil.md` and
  `jira-sok.md`.
- **One replica.** A correctness constraint, not capacity. The rollout is
  surge-first: during a deploy two pods run while the new one boots, and both
  serve for a few seconds. See the comment in `nais/app.yaml`.
- **No scheduler, no watchers.** They start only for bots with platform tokens,
  and this bot has none. Do not add `SCHEDULER_ENABLED`: from muninn `248495bb`
  it also gates the hourly cleanup of traces (7 days), prompt snapshots (3 days
  chat), chat citations and chat text, which runs on the pod, and `false` turns
  it off.
- **Colleague chat content is personopplysninger, and lands in three stores**,
  all in Cloud SQL: `messages` and `activity_log`, keyed to a NAVident, and
  `answer_source_checks`, which holds the claims of each checked answer word for
  word, keyed to the answer's message. The
  `nais` profile drops the log line that used to preview message text at `info`;
  the `activity_log` copy is admin-zone by design.

  How long they live: "Chat-text retention" below.

  **None on disk, and the manifest is what makes that true.** muninn's file sink
  defaults to a daily-rotating JSONL under `./logs`, so without `LOG_DIR=none`
  there would be one more copy on the container filesystem — bounded only by its
  own 7-day rotation, on a pod with no volume, and carrying message previews
  from the handlers the `nais` profile's `info`→`debug` demotion does not cover
  (it demotes `src/core/message-processor.ts` only; the Slack, voice and
  response handlers log previews of their own). `nais/app.yaml` sets it. Nothing
  is lost: the console sink still goes to the platform's log aggregator, and the
  `/api/logs*` route group is not registered on this profile anyway, so nothing
  could read the file.

## Chat-text retention

`CHAT_TEXT_RETENTION_DAYS=90` in `nais/app.yaml` makes muninn's hourly cleanup
delete **each message, and its copy in `activity_log`, 90 days after it was
written**. The window follows the message, not the thread, so a long thread loses
its start while the rest stays. The question text in the search statistics is
cleared after the same 90 days.

**It holds only for a muninn SHA from `fc59d8e8` (RuneLind/muninn#1009) on.** An
older one ignores the variable and deletes no messages; that includes `ea6647ce`,
the SHA deployed on 2026-12-18. `deploy.yml` and `scripts/deploy.sh` both warn about
such a SHA and go on, so a rollback still works. The next deploy of a newer SHA
deletes what fell due meanwhile.

**The check of an answer goes with the answer.** Its row in
`answer_source_checks` is deleted by the database itself when the answer's
message is, after the 90 days or with the conversation. So it is deleted on an
older muninn ref too, whenever that ref deletes the message. The row holds:

- `claims`: every claim of the answer word for word, with its number and mark.
  One that got a place in the fag wiki also has the wiki's name, the page's
  title and path, the heading, the sentence or the table row with the names of
  its columns, the text around it, and the words of the claim that the place
  lacks. When the page has several equal places, it says which one, and how many
  there are. A fingerprint of the page (`hash`) shows whether it has changed.
- `state` and `reason`: done, failed or left out, and why. One that failed or was
  left out has no claims.
- `message_id`, `question_id`, `earlier_id` and `had_earlier`: which messages the
  answer, the question and the one before it are, and whether there was one
  before it. The text of the two questions is not copied.
- `model`, `ms`, `claims_version` and `created_at`: the model, the time it took,
  the version of the rules that cut the answer into claims, and when.

**What stays.** The thread keeps its name and description, and opens empty once
every message is gone. Error rows in `activity_log` stay too and can quote the
model. The full list is in muninn's
[`src/db/CLAUDE.md`](https://github.com/RuneLind/muninn/blob/main/src/db/CLAUDE.md),
"Chat-text retention"; its last column says what an ordinary user here can cause.

**What can hold a message's text past its 90 days:**

- **A Jira draft made from a thread** has its own 90 days, counted from when the
  draft was made. One made from an 80-day-old message keeps that text until about
  170 days after the message was written.
- **Prompt snapshots (3 days) and traces (7 days)** have their own windows, which
  come on top: a snapshot quotes the thread's history as it was when made. Both
  numbers are muninn's defaults; `nais/app.yaml` sets neither.
- **Cloud SQL's own backups** keep deleted rows for up to 7 more days.
- **nais takes a daily copy outside Google.** Its documentation does not say how
  long that copy is kept.

So there is no single number for when the last copy is gone. The chat shows the 90
days and the thread name in `bots/melosys/welcome.md`, and
`scripts/samtaletekst.test.ts` keeps the number there equal to the one in
`nais/app.yaml`.
