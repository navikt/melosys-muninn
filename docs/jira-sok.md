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
  too.

  The birth date can be written with a two-digit or a full year, with or without
  separators, day or year first. Between it and the last five digits there can be
  up to 10 characters that are not letters, a clock time, Jira or HTML markup, a
  line break, or up to 30 characters of text; after a full year, that text must
  have a word like `pnr` or `fnr`. Percent escapes, `\u0022` and HTML entities are
  decoded first. A ten-digit number is also tried with a zero in front.
  `build/identnummer.test.ts` has every combination.

  Not found: a number in an image or attachment (the file has none), one with
  digits glued to it, and one spelled in words.
- **A collection that is not ready**: one where Huginn has not replaced the
  names of colleagues, one with another number of documents than its manifest
  says, or one with fewer than 1,500 issues.
- **The wrong bucket**: one that belongs to another project, is not closed to
  the public, keeps old versions or deleted files, or can refuse a delete. The
  bucket's name is fixed in `build/jira-fil.ts`, so Jira text cannot go to a wiki
  bucket by a typo.

NAV idents and e-mail addresses are counted and let through. Huginn has already
replaced the idents of colleagues.

To take one issue out, publish again with `--uten MELOSYS-123`. The app drops it
within ten minutes. Give the option every time until the issue is gone from the
collection, or fixed in Jira and fetched again. For an epic, the title is also
taken out of the issues under it. The script names the issues whose text still
has the title. To take everything out:

```sh
gcloud storage rm gs://melosys-jira-sok/jira.json
```

`--ut <file>` writes the file locally instead, for trying the search on a
laptop. It writes only a new file, readable by you alone, and refuses a path
inside any git repository.
