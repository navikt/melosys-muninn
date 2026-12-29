# melosys-jira-sok

Search in the team's Jira issues for the melosys bot. The issues are published
as one file in a private bucket, and a small app reads it.

## Publishing the issues

`scripts/publiser-jira.ts` builds the file from Huginn's `jira-issues`
collection on the curator's laptop, scans it, and uploads it to
`gs://melosys-jira-sok/jira.json`.

```sh
bun scripts/publiser-jira.ts --dry-run <huginn>/data/collections/jira-issues   # build and scan only
bun scripts/publiser-jira.ts <huginn>/data/collections/jira-issues             # asks before it uploads
```

**Do not upload before the TryggNok for the Jira search is approved.** The
script cannot check that, so its question asks about it.

What stops the upload:

- **Anything shaped like a fødselsnummer**, in any field of any issue:
  fødselsnummer, D-nummer and numbers of test persons (month + 40 or + 80). One
  hit stops the whole file. There is no exception list: fix the issue in Jira,
  fetch it again, rebuild the collection. The script prints issue keys, never the
  text. A long id that happens to have a valid date and check digits stops it
  too. So can a log line where other numbers follow the time stamp, such as a
  status and a duration (`200 12ms`) or a process id: up to 8 in 100 of them do.
  A number before the time stamp can do the same, and so can a time stamp alone
  when it has 5, 7 or 9 decimals or a space before the time zone.

  The birth date can be written with a two-digit year (day, month, year) or a
  full year (day or year first), with or without separators. Between it and the
  last five digits there can be up to 10 characters that are not letters, a clock
  time, Jira or HTML markup, a line break, or up to 30 characters of text; after a
  full year, that text must have a word like `pnr` or `fnr`. Percent escapes,
  `\u0022` and HTML entities are decoded first. A ten-digit number is also tried
  with a zero in front. The tables in `build/identnummer.test.ts` list the
  spellings that are tested.

  Not found: a number in an image or attachment (the file has none), one with
  digits glued to it, one spelled in words, a birth date with a month name, with
  the month first or with a two-digit year first, and the last five digits before
  the date. Nor digits from another alphabet, digits written as `\u{31}` or
  behind an octal escape, one behind four or more levels of percent encoding, or
  one that has lost its leading zero and has thousands separators. Numbers of
  test persons with month + 80, and numbers with the check digits that start in
  2032, are found in fewer odd groupings than the others, thousands separators
  among them.
- **A collection that is not ready**: one where Huginn has not replaced the
  names of colleagues, one with another number of documents than its manifest
  says, or one with fewer than 1,500 issues.
- **The wrong bucket**: one that belongs to another project, is not closed to
  the public, keeps old versions or deleted files, or can refuse a delete. The
  bucket's name is fixed in `build/jira-fil.ts`, so Jira text cannot go to a wiki
  bucket by a typo.

NAV idents and e-mail addresses are counted and let through. Huginn has already
replaced the idents of colleagues.

To take issues out, see "Taking issues out" below.

`--ut <file>` writes the file locally instead, for trying the search on a
laptop. It writes only a new file, readable by you alone, and refuses a path
inside any git repository.

## The app

`melosys-jira-sok` runs in `prod-gcp`, beside `melosys-muninn`. It has no
dependencies: `build/jira-sok.ts` and the files it imports, on the same base
image as the other apps.

- **Two tools, over MCP on `POST /mcp`.** `jira_sok` finds issues from words,
  with filters for status, epic and last change. `jira_les` gives one issue.
  Every answer has the issue's address in Jira. The server keeps no session and
  answers plain JSON, so a restart or a second pod is invisible to the client.
- **Who reaches it.** Only `melosys-muninn`, by the access policy. No ingress and
  no login of its own.
- **What it reaches.** Only `storage.googleapis.com`. It reads the bucket with
  the pod's own service account, and only when the bucket belongs to the team's
  project.
- **Fødselsnumre are looked for again**, when the file is read and in every
  answer. A number that is found is replaced by `[fjernet identnummer]`; when the
  place cannot be pointed out, the line or the whole text is hidden. The log then
  has the issue key, never the number.
- **A new file is picked up within ten minutes.** The index is built in memory
  and takes over when it is complete. If the new file cannot be read, the old
  index stays for about an hour, and the app tries again every minute or so.
- **The log never has the questions or the text of an issue.**

The search is by words, not by meaning: BM25 with the title weighted, a light
stemmer, and parts of compound words.

### On a laptop

```sh
bun scripts/publiser-jira.ts --ut /tmp/jira.json <huginn>/data/collections/jira-issues
JIRA_SOK_FIL=/tmp/jira.json PORT=8099 bun build/jira-sok.ts
```

Delete the file afterwards. The image, with a made-up issue:

```sh
docker build -f build/Dockerfile.jira-sok -t jira-sok . && scripts/jira-sok-bildesjekk.sh jira-sok
```

### Taking issues out

**One issue:** publish again with `--uten MELOSYS-123`. The app drops it within
ten minutes. Give the option every time until the issue is gone from the
collection, or fixed in Jira and fetched again. For an epic, the title is also
taken out of the issues under it. The script names the issues whose text still
has the title.

**Everything:**

```sh
gcloud storage rm gs://melosys-jira-sok/jira.json
```

The app drops the whole index within ten minutes and says that Jira is not
loaded.

**An answer that already showed the text:** neither command changes it. It stays
in the person's thread for up to 90 days. Ask the person to delete the thread in
the chat, which deletes its messages at once. The main thread, «Hovedsamtale» in
the chat, cannot be deleted there; its messages go when their 90 days are up.
Copies stay after the messages are gone, by a delete or by age: the prompt
snapshots for 3 days, the backups, and a Jira draft made from the thread.
`docs/PREREQUISITES.md`, "Chat-text retention", has more of them and the times
that are known, and links to muninn's full list. So do not report the text as
gone.

**Check that it worked**, both times:

```sh
kubectl --context prod-gcp -n teammelosys logs deploy/melosys-jira-sok -c melosys-jira-sok --timestamps | tail
```

After your change there must be a line with `Lastet Jira-filen` and the number of
issues the script printed, or with `Det ligger ingen Jira-fil i bøtta` when you
deleted the file. `Fikk ikke hentet Jira-filen` means that the app got no usable
file, and `grunn` says why. An unusable file (`filen er …`) must be published
again, and `bøtta svarte 403` means no access. A time-out or an error from Google
passes by itself. The app then keeps the old issues for about an
hour and tries again every minute or so. After that it drops them all, until it
gets a file. No alert is sent.

### First deploy

1. Merge, then run
   [deploy-jira-sok](https://github.com/navikt/melosys-muninn/actions/workflows/deploy-jira-sok.yml).
   nais creates the bucket. The app gets ready with an empty bucket, and both
   tools say that Jira is not loaded.
2. Check the pod, and that the bucket was found:

   ```sh
   kubectl --context prod-gcp -n teammelosys get deploy,pod -l app=melosys-jira-sok
   kubectl --context prod-gcp -n teammelosys logs deploy/melosys-jira-sok -c melosys-jira-sok
   ```

   The log must say `Det ligger ingen Jira-fil i bøtta`. `metadatatjenesten
   svarte 404` or `403`, or `bøtta svarte 403`, just after the first deploy means
   that access is not in place yet; the app tries again every minute. On
   2026-12-29 it took two minutes.
3. Give the curator write access to the bucket. A project owner or editor has it
   already. Otherwise one of them runs:

   ```sh
   gcloud storage buckets add-iam-policy-binding gs://melosys-jira-sok \
     --member=user:<curator e-mail> --role=roles/storage.objectUser
   ```

4. Wait for the TryggNok. Then publish the file, as above, and see `Lastet
   Jira-filen` in the log.

### Connecting the bot

The bot has the app as the server `jira-sok` in `bots/melosys/.mcp.json`, and
`nais/app.yaml` has the outbound rule. Both reach prod with the next muninn
deploy, `scripts/deploy.sh <full sha>`; `docs/bot-folder-notes.md` §4 has the
details. Merge the entry after the first upload: until then every Jira call
answers that Jira is not loaded, and an answer that made one is not checked
against the fag wiki.

After the deploy, ask in `/chat`:

1. A question about the fag. It must be answered from the fag wiki, with its
   check, as before. HTTP 400 means that the model refused a tool description,
   and then every question fails. The muninn log gives only the code and the
   status, not which tool it was. Take the `jira-sok` entry out of `.mcp.json`
   and the test of it out of `scripts/jira-sok-kobling.test.ts`, merge, and
   deploy the same SHA again.
2. A question about why something was made. The answer must link to the issue and
   give the date of the copy.
3. A code question. It must use the code tools, as before.

The weekly scan (`docs/runtime-image.md`) opens an issue for this app if it runs
before the first deploy, because it then finds no deployed image.
