# Documentation checks

`check_docs.py` checks the design package against itself. Nothing in `docs/` is
generated, so the schema, the data dictionary, the ERD source and the published
image drift by hand; this script fails loudly, with a file and a line, when they
disagree.

Run it from the repository root:

```bash
python3 tools/check_docs.py                 # checks this checkout
python3 tools/check_docs.py --root /other   # checks another checkout or worktree
python3 tools/check_docs.py --list-checks   # what it checks, one line each
```

Exit status is 0 when everything agrees and 1 when it does not. Python 3
standard library only; it reads files and never writes one.

## What it checks

| Check | What it proves |
| --- | --- |
| `schema-dictionary` | Every table, column, column order and column type in `database-schema.md` appears the same way in `data-dictionary.md`, and nothing appears in only one of them |
| `erd-schema` | Every Mermaid entity and attribute in `ERD.md` matches the schema table, in order, by base type |
| `names` | Every `ck_`, `ix_`, `uq_` and `fk_` name cited anywhere in `docs/` exists in the schema inventory |
| `counts` | Every package-level count stated in prose (tables, columns, foreign keys, relationships, named constraints, named indexes, `NUMERIC` columns) equals the counted objects |
| `renderer` | The ERD recipe names one Mermaid CLI version, does not use the removed `-w` flag, states one scale per document, and quotes the image dimensions that `ERD.png` actually has |
| `tokens` | No account-token lifetime is stated as an hour, a day or 24 hours; the three purposes are named wherever the purpose set is documented; `ck_account_token_purpose` allows all three; `ck_account_token_short_lived` enforces 15 minutes; any stated constraint count on the table is the real one |
| `seeds` | `language.is_default` is described as a mirror of `store_setting.default_language_code`, the fallback order reads from the setting, the seeds are `('ar','العربية',true)` and `('en','English',false)`, the setting is seeded `'ar'`, and `uq_language_default` is the partial index |
| `registration` | API-001, UC-AA-01 step 3 and the `ACCOUNT` entity all carry `account.password_changed_at` |
| `api` | The register and the specifications hold the same operations, each section heading states its real count, and the model, permission and error-code inventories match the counts the contract states |
| `format` | No trailing whitespace, no tabs, no CRLF, and every document ends with a newline |

## What it cannot catch

- Meaning. It compares what the documents state, not whether the statement is
  the right design. A rule repeated identically in four documents passes even if
  the rule is wrong.
- Column lengths and defaults in the ERD. Mermaid has no syntax for
  `VARCHAR(254)` or a default, so the ERD check compares base types only.
- Prose that describes a count without the noun it counts ("twenty-five codes",
  "the tables below"), and any count below the threshold the script uses to tell
  a package-level claim from a single-table statement.
- Historical references. A name or count introduced as replaced or removed is
  skipped, so a stale sentence that does not say it is stale is the only kind it
  catches.
- Whether `ERD.png` was rendered from the current source. It reads the image
  header for width and height and checks the recipe; it does not render the
  Mermaid block and compare pixels.
- Anything outside `docs/`: `README.md`, the requirements baseline's own wording
  and the use cases' prose are checked only where they state the facts above.
