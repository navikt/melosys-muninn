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
script cannot check that, so it asks.

What stops the upload:

- **Anything shaped like a fødselsnummer**, in any field of any issue:
  fødselsnummer, D-nummer and numbers of test persons. The number is also found
  inside a link (`%22…%22`), over two lines, with up to 20 other characters
  between the birth date and the last five digits, and behind a date with the
  whole year. `build/identnummer.ts` has the shapes. One hit stops the whole
  file. There is no exception list: fix the issue in Jira, fetch it again,
  rebuild the collection. The script prints issue keys, never the text. A long
  id that happens to have a valid date and check digits stops it too.
- **A collection that is not ready**: one where Huginn has not replaced the
  names of colleagues, one with another number of documents than its manifest
  says, or one with fewer than 1,500 issues.
- **The wrong bucket**: one that belongs to another project, is not closed to
  the public, or keeps old versions or deleted files. The bucket's name is fixed
  in `build/jira-fil.ts`, so Jira text cannot go to a wiki bucket by a typo.

NAV idents and e-mail addresses are counted and let through. Huginn has already
replaced the idents of colleagues.

To take one issue out, publish a new file without it. To take everything out:

```sh
gcloud storage rm gs://melosys-jira-sok/jira.json
```

`--ut <file>` writes the file locally instead, for trying the search on a
laptop. It refuses a path in this repo, which is public.
