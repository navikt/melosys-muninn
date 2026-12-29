# Why the nais bot folder looks the way it does

_Prose lives here rather than in `bots/melosys/` because an unknown key in
`config.json` warns at discovery and a stray file ships in the image._

Five things in here are not preferences. Each is the difference between a
working pod and a broken one, and none of them is visible from the file it
lives in.

## 1. The folder must exist at all

`bots/*` is gitignored in public muninn and only `bots/jarvis/` is tracked, so a
build from that repo contains no bot. `discoverAllBots()` finding zero folders
calls `process.exit(1)` — the failure is a CrashLoopBackOff, not an empty chat.
This folder is copied into the build context by `.github/workflows/deploy.yml`,
which also strips the `bots/` line out of the checkout's own `.dockerignore` —
**derived in the workflow, behind a `grep -q` that refuses if the line is not
there**, rather than checked in as a second copy of that file. An upstream
rename breaks the build instead of silently dropping an exclusion.

A bot needs only a `CLAUDE.md` to be discovered. Platform tokens (Telegram,
Slack) are what make it a *live bot*, and this one deliberately has none:
without them no scheduler starts and no watchers run, which is exactly what a
chat-only pod wants. **Do not add `SCHEDULER_ENABLED` to the manifest** without
re-reading that sentence. From muninn `248495bb` (#661) the variable also gates
the hourly retention cleanup, which runs without platform tokens and deletes
traces, prompt snapshots, chat citations and, with `CHAT_TEXT_RETENTION_DAYS`
set, chat text; `SCHEDULER_ENABLED=false` turns that cleanup off, so leave it
unset.

## 2. `connector` must be pinned, and must not be `claude-cli`

`resolveConnector` falls back to `claude-cli` when a bot names no connector, and
the nais image (`build/Dockerfile.nais`) installs no Claude CLI — there is no `claude`
binary in it. muninn's `nais` profile refuses CLI spawns in `spawnHaiku`, which
covers the Haiku router, the watchers and the scheduler — but **not the chat
connector**. So an unpinned bot spawns a missing binary on every turn, and this
one line is the only thing standing between the pod and that. muninn's own boot
log says so.

## 3. `haikuBackend` must be pinned too — and `vertex` is the same endpoint as the turn

The default for a non-`copilot-sdk` bot is `cli`, which does not exist here.
`vertex` is set instead, and it reaches **the same approved Vertex endpoint the
chat turn does** — which was the whole compliance point of muninn #484. It needs
no addition to `accessPolicy.outbound.external`, and it defaults to
`google/gemini-2.5-flash-lite` (override with `HAIKU_VERTEX_MODEL`). That
default does not exist on `eu`, so `nais/app.yaml` sets
`google/gemini-3.5-flash-lite`, measured reachable there on 2026-12-18.

An earlier version of this file pinned `anthropic` and argued the opposite way:
Haiku is almost never called on this pod (the three extractors are force-disabled
for an `entra` identity, the `research_knowledge` decomposer needs an MCP tool
that does not exist here — §4 — and the scheduler never starts, §1), so leaving
`api.anthropic.com` off the default-deny egress list would make an unexpected
call fail at the network rather than reach an unapproved provider.

That argument was sound and is now the weaker one, because **it rests on a
negative that a later config change breaks quietly**: the day huginn lands on
nais and `.mcp.json` gains the `research` entry, the decomposer starts calling
Haiku on every lookup and the `anthropic` pin becomes a hard failure in front of
a colleague. Correct-by-construction beats fails-closed-by-absence here.

Unlike the chat connector, this backend derives nothing from `baseUrl`:
`resolveVertexHaikuTarget` reads `ANTHROPIC_VERTEX_PROJECT_ID` **or**
`VERTEX_PROJECT_ID`, and `CLOUD_ML_REGION` **or** `VERTEX_REGION`. That is why
`nais/app.yaml` still carries two Vertex env variables after
`CLAUDE_CODE_USE_VERTEX` was deleted — they exist for this one consumer, under
muninn's own names, with the SDK's names left unset so the `claude-sdk` path
stays off.

## 4. `.mcp.json` holds the fag wiki search, the code tools and the Jira search

The bot has three tool servers: `yggdrasil`, the code tools, and `jira-sok`, the
team's Jira issues (both at the end of this section), and `wiki-sok`, the fag wiki search (`build/wiki-sok.ts`, see the
README). `wiki-sok` gives the model two tools, `fagwiki_sok` and
`fagwiki_les`, over the mirrored `melosys-fagwiki` root and nothing outside
it. The persona (`CLAUDE.md`) names three tool sets as the bot's only sources:
those two fag wiki tools, the code tools for melosys-eessi, melosys-web
and melosys-api, and the Jira tools. For each set it gives the answers for the failure cases, with
the tools' and muninn's own wording: for the fag wiki no tools, a tool error
and the wiki still loading, so none of them reads as a gap in the wiki; for
the code tools no tools, a call to correct and any other error, so a code
failure never reads as the fag wiki being down; for Jira no tools, Jira not
loaded and any other error, so a failure never reads as a missing issue.

```json
"wiki-sok": {
  "command": "bun",
  "args": ["/app/nais-skanner/build/wiki-sok.ts", "/tmp/wikis/melosys-fagwiki"],
  "env": { "AZURE_APP_CLIENT_SECRET": "", "DB_PASSWORD": "", "…": "" }
}
```

The path is where the deploy workflow copies the server in the image, and the
last argument is the root. `scripts/wiki-sok-bildesjekk.sh` starts the server
from this entry through muninn's `connectToServer` in the pushed image.

**The environment.** muninn starts a stdio server with its own `process.env`,
then the entry's `env` on top (`connectToServer` in muninn's
`src/ai/mcp-tool-caller.ts`, which the `openai-compat` connector uses). So the
server needs nothing in `env` to get its three values, `WIKI_MODEL_ROOTS`,
`WIKI_READONLY_ROOTS` and `WIKI_READER_BASE_URL`: they come from
`nais/app.yaml`, and removing `WIKI_MODEL_ROOTS` there switches the tool off.
`env` sets to `""` every other key the deployment spec and its `envFrom`
secrets set (all but those three): the names in the pod spec, the keys of the three `envFrom` secrets (Azure,
Cloud SQL, the admin secret) and `DATABASE_URL`, which
`build/nais-entrypoint.ts` copies from `DB_URL` (66 names, checked against the
pod's env names on 2026-12-07). It does not blank what Kubernetes, the image or
muninn add: the Kubernetes service links, `HOSTNAME`, `HOME` and `PATH`,
which the image and the container runtime set, the image's `BUN_*` and
`DASHBOARD_*`, and muninn's `HUGINN_TRACE_DEFAULT`. None
of those is a secret, and muninn finds `bun` through `PATH`. Inside the
process, `build/wiki-sok-env.ts` deletes everything but the three before the
MCP SDK loads; the blanking keeps the secrets out of the child's starting
environment as well. A key added later (a new key in an `envFrom` secret, a
new `env` entry) reaches the child's starting environment until it is added
here.

**`WIKI_READER_BASE_URL` is set in `nais/app.yaml`, never in `.mcp.json`.**
`/chat` makes a link only of `[text](url)` or `<url>`, and only with an
`http(s)` URL, so the tool's `lenke:` lines must be absolute. `nais/app.yaml`
sets the base to `{{ ingress }}`, as it sets `MUNINN_ALLOWED_ORIGINS`, so the
host is never typed twice. A value in the entry's `env` would override the
pod's, and an empty one is invalid and makes both tools answer with an error.
The deploy step "A bot that runs wiki-sok needs WIKI_READER_BASE_URL in
app.yaml, never in .mcp.json" fails when an entry's `env` sets it, when
`nais/app.yaml` has no `- name: WIKI_READER_BASE_URL` entry in the plain
block form (`- name:` with a `value:` line under it) whose value is
`"{{ ingress }}"` or an `https://` URL the step accepts (an ASCII host name,
no IP address, no whitespace, `?`, `#` or user name), when one of the three
names has more than one entry, and when the server's root (the argument right
after the one ending in `wiki-sok.ts`, which the server reads as
`process.argv[2]`) is not a whole entry of both `WIKI_MODEL_ROOTS` and
`WIKI_READONLY_ROOTS` there (tested by
`scripts/deploy-wiki-lenkebase-vakt.test.ts`). The URL check is meant to be
stricter than `lenkebase`, but the step reads `app.yaml` with awk, not a YAML
parser: other YAML forms (a quoted name, a value wrapped onto a second line, an
escape inside quotes) can be refused, or pass while `lenkebase` refuses the
decoded value, and a `- name:` under another list counts as a duplicate, so
keep the three entries in the plain form. The persona tells the model to
copy the `lenke:` value, character for character, into a plain Markdown link
(`[Sidetittel](https://…/wiki?wiki=melosys-fagwiki&relPath=…)`) under
«Kilder». Never angle brackets around the URL: `/chat` shows that form as
plain text (`scripts/persona-lenkemal.test.ts` refuses it in every persona).

**When the server fails.** From muninn `829da60d` (muninn #939), a server that fails to load is cached as failed and retried later
instead of on every turn, and the turn's system message gets a `[Tool status]`
line naming it. The persona answers that line, a missing `fagwiki_` tool and
`Unknown tool` the same way: the bot cannot search the fag wiki right now. A
server that dies after loading is spawned again by a later turn once its last
load is one retry interval old (`MCP_FAILED_SERVER_RETRY_MS`, default five
minutes), and a failed one by the first turn after its interval.

**The code tools: `yggdrasil`.** The second entry is an HTTP server, the
melosys-yggdrasil app (`docs/yggdrasil.md`):

```json
"yggdrasil": { "type": "http", "url": "http://melosys-yggdrasil/mcp" }
```

- **`type` must be `http`.** muninn opens a remote connection only for `http`
  and `sse`, and runs any other entry as a stdio command, so yggdrasil's own
  README example (`streamable-http`) fails here with "has no command". Only
  `http` gets muninn's new session when yggdrasil restarts and forgets the old
  one (muninn #954).
- **No `env`.** An HTTP server is another pod; it inherits none of muninn's
  environment, so there is nothing to blank.
- **The host is the app name**, through its Service on port 80, which nais
  points at the container's 9130. nais lets the call through only with the
  outbound rule `application: melosys-yggdrasil` in `nais/app.yaml` and the
  inbound rule `application: melosys-muninn` in `nais/yggdrasil/app.yaml`.
  `scripts/yggdrasil-kobling.test.ts` checks the four places against each
  other: the entry's type, its host against `nais/yggdrasil/vars.json`, both
  rules, and the repo list in `YGGDRASIL_REPOS` against what yggdrasil accepts
  and the persona names.

The persona sends questions about the code in melosys-eessi, melosys-web and
melosys-api to these tools instead of the fag wiki, lists every caller
`symbol_context` gives, and links each symbol with the `github_url` the tool returns, copied
into a plain Markdown link. For melosys-web, too, the callers come from
yggdrasil's call graph: functions, components and class methods that call a
symbol or render it as JSX. The persona says what the graph misses (calls on a
variable, a prop or a destructured value, top-level code, and calls directly
inside test-framework callbacks such as `describe`, `it` and `test`), so when
`callers` is empty for a melosys-web symbol the bot searches for the name with
`search_pattern` and says the answer rests on a text search, and it never
calls a list of test callers complete. When `symbol_context` or `impact`
answers a short name, or a name that exists in several repos, with a list of
`candidates`, the bot picks one by its `file` and calls the same tool again
with that `qualified_name` and `repo`; when none fits, it goes back to
`search` and uses the `qualified_name` of a hit.

**The Jira tools: `jira-sok`.** The third entry is the melosys-jira-sok app
(`docs/jira-sok.md`), an HTTP server like yggdrasil:

```json
"jira-sok": { "type": "http", "url": "http://melosys-jira-sok/mcp" }
```

The persona uses them for a named issue, for why something was made or changed,
and for known bugs. A question about how something works goes to the fag wiki
alone, because muninn does not check an answer that also used another tool.
`scripts/jira-sok-kobling.test.ts` checks the entry against
`nais/jira-sok/vars.json`, and the persona against the tools' names and answers.

**Still not here: huginn.** muninn's `research_knowledge` is a proxy to huginn
at the bot's `knowledgeApiUrl`, and huginn is not on nais. Shipping it would
give the model a tool that connection-refuses on every call. The Jira
composer's `Full` depth stays unreachable (it needs a `code` server as well
as `yggdrasil`); its pre-flight fails cleanly, but says "the server is down" rather
than "not in this instance". When huginn lands, the entry is

```json
"research": { "type": "http", "url": "http://127.0.0.1:9190/mcp/melosys" }
```

…plus a `knowledgeApiUrl` pointing at a huginn the pod can reach, and an
`accessPolicy.outbound.rules` entry for it.

## 5. `model` is pinned; `baseUrl` is the one the workflow writes

`model` is `google/gemini-3.8-flash` — **with the `google/` publisher prefix**,
without which Vertex answers `400`. It is no longer an open question: measured
2026-08-28, `europe-north1` carries zero Claude models, so the `claude-sdk` +
`CLAUDE_CODE_USE_VERTEX` path this folder used to describe is dropped. See
`docs/PREREQUISITES.md` §7.

`baseUrl` is the value that is still `REPLACE_ME_vertex_baseurl`, and it stays
that way in git **on purpose**. The deploy workflow builds it from `gcp_project`
and `vertex_region` and `jq`-assigns it into the copy of this folder it overlays
into the build context, so the project and the region are stated once in
`nais/vars.json` and derived everywhere else.

Two consequences:

- **Do not fill it in by hand.** A hand-written copy is a second place the
  project and the region live, and nothing compares them. A project mismatch
  means `roles/aiplatform.user` is granted on one project while every turn calls
  another: Google answers `403`, and the connector's refresh matches `401` only,
  so there is no retry and no diagnostic.
- **The KEY must stay present.** A `jq` assign would happily create a missing
  key, and then the workflow's `REPLACE_ME` backstop has nothing to catch — a
  removed or non-matching assign would ship a bot with no `baseUrl` and no guard
  firing.

Nor is the URL a literal with angle brackets. `REPLACE_ME_vertex_baseurl` is
what the grep can see; a `https://<region>-…` placeholder is invisible to it and
would ship `<region>` into every request URL.
