#!/usr/bin/env python3
"""Consistency checker for the ToolHub documentation package.

The package states the same facts in four places: `database-schema.md`,
`data-dictionary.md`, the Mermaid source in `ERD.md`, and the published
`ERD.png`. The API documents state counts that depend on those inventories.
Nothing here is generated, so the documents drift by hand; this script fails
loudly, with a file and a line, when they disagree.

Usage:
    python3 tools/check_docs.py [--root PATH] [--list-checks] [--quiet]

`--root` defaults to the repository root inferred from this file's location,
so the same script can be pointed at any checkout or worktree:

    python3 tools/check_docs.py --root /path/to/other/checkout

Exit status is 0 when every check passes and 1 when any problem is found.
Standard library only. It reads files and never writes one.
"""

import argparse
import os
import re
import struct
import sys

SCHEMA = "docs/database/database-schema.md"
DICT = "docs/database/data-dictionary.md"
ERD = "docs/database/ERD.md"
PNG = "docs/database/ERD.png"
API = "docs/api/api-contract-specification.md"
MODELS = "docs/api/api-data-models.md"
ERRORS = "docs/api/api-error-handling.md"
PERMS = "docs/api/api-authentication-authorization.md"
PERM_MATRIX = "docs/use-cases/permission-matrix.md"
REGISTER = "docs/use-cases/decision-and-conflict-register.md"
USECASES = "docs/use-cases/accounts-authentication-use-case-specification.md"
CHANGEMAP = "docs/use-cases/decision-change-map.md"
OVERVIEW = "docs/architecture/architecture-overview.md"
DIAGRAMS = "docs/architecture/system-diagrams.md"
MODULES = "docs/architecture/backend-modules.md"
ARCH_API = "docs/architecture/api-architecture.md"
AUTHZ = "docs/architecture/authentication-authorization.md"
WORKFLOWS = "docs/architecture/key-workflows.md"
DECISIONS = "docs/architecture/architecture-decisions.md"
MAPPING = "docs/architecture/ERD-architecture-mapping.md"

# Every document of the architecture package carries the same package version.
ARCH_DOCS = [OVERVIEW, DIAGRAMS, MODULES, ARCH_API, AUTHZ, WORKFLOWS, DECISIONS, MAPPING]

# Every document of the API contract package carries the same package version.
API_DOCS = [API, MODELS, ERRORS, PERMS, "docs/api/api-traceability-matrix.md"]

# Every document of the database package carries the same approval.
DATABASE_DOCS = [SCHEMA, DICT, ERD]

# Every document of the use case package carries the same approval.
USE_CASE_DOCS = [
    "docs/use-cases/README.md", USECASES, REGISTER, CHANGEMAP, PERM_MATRIX,
    "docs/use-cases/traceability-matrix.md", "docs/use-cases/use-case-diagrams.md",
]

# Documents that quote the Database ERD renderer recipe. `system-diagrams.md`
# is deliberately absent: it documents the architecture-diagrams artifact, and
# the two renderer versions are allowed to differ.
RENDERER_DOCS = [ERD, OVERVIEW, CHANGEMAP]

PURPOSES = ["PASSWORD_RESET", "EMAIL_CHANGE", "REACTIVATION"]
FORBIDDEN_TOKEN_LIFETIMES = re.compile(
    r"\b(one hour|1 hour|24 hours|twenty-four hours|one day|1 day)\b", re.I
)
TOKEN_CONTEXT = re.compile(
    r"account_token|reset link|email change link|verification token|reactivation link|"
    r"account token",
    re.I,
)

CHECKS = [
    ("schema-dictionary", "Every table, column, column order and column type in the schema matches the data dictionary"),
    ("erd-schema", "Every ERD entity and attribute matches the schema, in order and by base type"),
    ("names", "Every ck_/ix_/uq_/fk_ name cited anywhere in prose exists in the schema inventory"),
    ("counts", "Every package-level count stated in prose equals the counted objects"),
    ("renderer", "The ERD renderer recipe, version, scale and stated dimensions agree with ERD.png"),
    ("tokens", "No account-token lifetime of an hour, a day or 24 hours; all three purposes wherever the set is documented"),
    ("seeds", "language.is_default is a mirror of store_setting.default_language_code, and the seeds agree"),
    ("registration", "API-001, UC-AA-01 and the ERD all carry account.password_changed_at"),
    ("api", "Endpoint, model, permission and error-code inventories agree with the counts stated in prose"),
    ("format", "No trailing whitespace, no tabs, and every document ends with exactly one newline"),
    ("version", "Every document of the architecture and API contract packages states the same package and document version"),
    ("decisions", "The decision-record count matches the records, and the index lists every record"),
    ("diagram-tables", "Diagram 4 names every table in the schema inventory, and names no table that is not in it"),
    ("endpoint-map", "The architecture's endpoint map covers exactly the operations the approved contract defines"),
    ("mapping-fks", "The cross-module foreign-key list matches its stated count and cites only real foreign keys"),
    ("mermaid", "Every Mermaid block opens and closes the same number of blocks"),
    ("status", "Every document of the three packages states the same approval, and no status note still says Pending Review"),
    ("permissions", "The permission catalogue lists exactly the approved permission codes, and the stated count agrees"),
    ("schema-revision", "Every dependency row cites the database schema at its current revision"),
]

problems = []
checked = {}


def problem(path, line, check, message):
    problems.append((path, line, check, message))


def count(check, n=1):
    checked[check] = checked.get(check, 0) + n


def read(root, rel):
    with open(os.path.join(root, rel), encoding="utf-8") as handle:
        return handle.read().split("\n")


def cells(line):
    """Split a markdown table row into stripped cells."""
    return [part.strip() for part in line.strip().strip("|").split("|")]


def is_separator(row):
    return bool(row) and set(row[0]) <= set("-: ")


def untick(text):
    return text.replace("`", "").strip()


# --------------------------------------------------------------------------
# Parsers
# --------------------------------------------------------------------------

SCHEMA_TABLE_HEADING = re.compile(r"^### 3\.\d+ `([a-z_]+)`")
DICT_TABLE_HEADING = re.compile(r"^## \d+\. `([a-z_]+)`")


def parse_schema(lines):
    """Return {table: {line, cols:[(name, type, fk, line)], checks, indexes}}."""
    tables = {}
    current = None
    mode = None
    for number, line in enumerate(lines, 1):
        match = SCHEMA_TABLE_HEADING.match(line)
        if match:
            current = match.group(1)
            tables[current] = {"line": number, "cols": [], "checks": [], "indexes": []}
            mode = None
            continue
        if not line.startswith("|"):
            mode = None
            continue
        row = cells(line)
        if not row or is_separator(row):
            continue
        head = row[0]
        if head == "Column" and len(row) > 3 and "PostgreSQL" in row[1]:
            mode = "cols"
            continue
        if head == "Constraint":
            mode = "checks"
            continue
        if head == "Name" and len(row) > 1 and "Definition" in row[1]:
            mode = "indexes"
            continue
        if current is None or mode is None:
            continue
        if mode == "cols":
            fk = row[3] if len(row) > 3 else ""
            tables[current]["cols"].append((untick(row[0]), untick(row[1]) if len(row) > 1 else "", fk, number))
        elif mode == "checks":
            name = untick(row[0])
            if name.startswith("ck_"):
                tables[current]["checks"].append((name, row[1] if len(row) > 1 else "", number))
        elif mode == "indexes":
            name = untick(row[0])
            if name.startswith("ix_") or name.startswith("uq_"):
                tables[current]["indexes"].append((name, row[1] if len(row) > 1 else "", number))
    return tables


def parse_dictionary(lines):
    tables = {}
    current = None
    mode = None
    for number, line in enumerate(lines, 1):
        match = DICT_TABLE_HEADING.match(line)
        if match:
            current = match.group(1)
            tables[current] = {"line": number, "cols": []}
            mode = None
            continue
        if not line.startswith("|"):
            mode = None
            continue
        row = cells(line)
        if not row or is_separator(row):
            continue
        if row[0] == "Column" and len(row) > 1 and row[1] == "Data type":
            mode = "cols"
            continue
        if current is None or mode != "cols":
            continue
        tables[current]["cols"].append((untick(row[0]), untick(row[1]) if len(row) > 1 else "", number))
    return tables


def parse_erd(lines):
    """Return (entities, edges) from the mermaid block."""
    entities = {}
    edges = []
    inside = False
    current = None
    entity_re = re.compile(r"^\s{4}([A-Z][A-Z0-9_]*)\s*\{\s*$")
    attr_re = re.compile(
        r"^\s+([A-Za-z][A-Za-z0-9_]*)\s+([A-Za-z][A-Za-z0-9_]*(?:\(\d+\))?)(?:\s+(?:PK|UK|FK)(?:,(?:PK|UK|FK))*)?\s*$"
    )
    edge_re = re.compile(r"^\s+([A-Z][A-Z0-9_]*)\s+[|}{o][|}{o]--[|}{o][|}{o]\s+([A-Z][A-Z0-9_]*)")
    for number, line in enumerate(lines, 1):
        if line.strip().startswith("```mermaid"):
            inside = True
            continue
        if inside and line.strip() == "```":
            inside = False
            current = None
            continue
        if not inside:
            continue
        match = entity_re.match(line)
        if match:
            current = match.group(1)
            entities[current] = {"line": number, "attrs": []}
            continue
        if current and line.strip() == "}":
            current = None
            continue
        if current:
            match = attr_re.match(line)
            if match:
                entities[current]["attrs"].append((match.group(2), match.group(1), number))
                continue
        match = edge_re.match(line)
        if match:
            edges.append((match.group(1), match.group(2), number))
    return entities, edges


def png_size(root):
    with open(os.path.join(root, PNG), "rb") as handle:
        head = handle.read(24)
    if head[:8] != b"\x89PNG\r\n\x1a\n":
        return None
    return struct.unpack(">II", head[16:24])


def markdown_files(root):
    found = []
    for base, _dirs, files in os.walk(os.path.join(root, "docs")):
        for name in sorted(files):
            if name.endswith(".md"):
                found.append(os.path.relpath(os.path.join(base, name), root))
    return sorted(found)


# --------------------------------------------------------------------------
# Checks
# --------------------------------------------------------------------------

def check_schema_dictionary(schema, dictionary):
    for name in sorted(schema):
        if name not in dictionary:
            problem(DICT, 1, "schema-dictionary",
                    f"table `{name}` is in the schema (line {schema[name]['line']}) but has no section here")
            continue
        count("schema-dictionary")
        schema_cols = [(c[0], c[1], c[3]) for c in schema[name]["cols"]]
        dict_cols = [(c[0], c[1], c[2]) for c in dictionary[name]["cols"]]
        schema_names = [c[0] for c in schema_cols]
        dict_names = [c[0] for c in dict_cols]
        for missing in [n for n in schema_names if n not in dict_names]:
            line = [c[2] for c in schema_cols if c[0] == missing][0]
            problem(DICT, dictionary[name]["line"], "schema-dictionary",
                    f"`{name}.{missing}` is in the schema (line {line}) but missing from the dictionary")
        for extra in [n for n in dict_names if n not in schema_names]:
            line = [c[2] for c in dict_cols if c[0] == extra][0]
            problem(DICT, line, "schema-dictionary",
                    f"`{name}.{extra}` is in the dictionary but not in the schema")
        if [n for n in schema_names if n in dict_names] != [n for n in dict_names if n in schema_names]:
            problem(DICT, dictionary[name]["line"], "schema-dictionary",
                    f"`{name}` columns are in a different order here than in the schema")
        for column in [n for n in schema_names if n in dict_names]:
            s_type = [c[1] for c in schema_cols if c[0] == column][0].upper().replace(" ", "")
            d_type = [c[1] for c in dict_cols if c[0] == column][0].upper().replace(" ", "")
            if s_type != d_type:
                line = [c[2] for c in dict_cols if c[0] == column][0]
                problem(DICT, line, "schema-dictionary",
                        f"`{name}.{column}` is `{s_type}` in the schema and `{d_type}` here")
    for name in sorted(dictionary):
        if name not in schema:
            problem(DICT, dictionary[name]["line"], "schema-dictionary",
                    f"table `{name}` has a section here but no section in the schema")


def base_type(kind):
    return re.sub(r"\(.*\)", "", kind).upper().strip()


def check_erd_schema(schema, entities):
    for name, entity in sorted(entities.items()):
        table = name.lower()
        if table not in schema:
            problem(ERD, entity["line"], "erd-schema", f"entity `{name}` has no table `{table}` in the schema")
            continue
        count("erd-schema")
        schema_cols = [(c[0], c[1], c[3]) for c in schema[table]["cols"]]
        erd_attrs = list(entity["attrs"])
        schema_names = [c[0] for c in schema_cols]
        erd_names = [a[0] for a in erd_attrs]
        for missing in [n for n in schema_names if n not in erd_names]:
            line = [c[2] for c in schema_cols if c[0] == missing][0]
            problem(ERD, entity["line"], "erd-schema",
                    f"`{table}.{missing}` is in the schema (line {line}) but missing from this entity")
        for extra in [n for n in erd_names if n not in schema_names]:
            line = [a[2] for a in erd_attrs if a[0] == extra][0]
            problem(ERD, line, "erd-schema",
                    f"attribute `{extra}` is in this entity but not in the schema table `{table}`")
        if [n for n in schema_names if n in erd_names] != [n for n in erd_names if n in schema_names]:
            problem(ERD, entity["line"], "erd-schema",
                    f"`{name}` attributes are in a different order here than in the schema")
        for attribute in [n for n in erd_names if n in schema_names]:
            s_kind = base_type([c[1] for c in schema_cols if c[0] == attribute][0])
            e_kind = base_type([a[1] for a in erd_attrs if a[0] == attribute][0])
            if s_kind != e_kind:
                line = [a[2] for a in erd_attrs if a[0] == attribute][0]
                problem(ERD, line, "erd-schema",
                        f"`{table}.{attribute}` is `{s_kind}` in the schema and `{e_kind}` here")
    for table in sorted(schema):
        if table.upper() not in entities:
            problem(ERD, 1, "erd-schema", f"table `{table}` has no entity in the ERD")


def check_names(schema, lines_by_file):
    inventory = set()
    for data in schema.values():
        inventory.update(name for name, _expr, _line in data["checks"])
        inventory.update(name for name, _definition, _line in data["indexes"])
    name_re = re.compile(r"\b(?:ck|ix|uq|fk)_[a-z0-9_]+\b")
    # A name introduced as replaced or removed is a historical reference, not a
    # claim about the current inventory. A trailing `_` marks a family prefix
    # such as `ck_inventory_*`.
    historical = re.compile(r"replac|remov|in place of|no longer|renam|supersed|\bold\b", re.I)
    for rel, lines in lines_by_file.items():
        for number, line in enumerate(lines, 1):
            if historical.search(line):
                continue
            for found in name_re.finditer(line):
                name = found.group(0)
                if name.endswith("_") or line[found.end():found.end() + 1] == "*":
                    continue
                if name not in inventory:
                    problem(rel, number, "names",
                            f"`{name}` is cited but does not exist in the schema inventory")
                else:
                    count("names")


def check_counts(schema, edges, lines_by_file):
    tables = len(schema)
    columns = sum(len(data["cols"]) for data in schema.values())
    fks = sum(1 for data in schema.values() for c in data["cols"] if c[2])
    named_checks = sum(len(data["checks"]) for data in schema.values())
    named_indexes = sum(len(data["indexes"]) for data in schema.values())
    numeric_12_2 = sum(1 for data in schema.values() for c in data["cols"]
                       if c[1].upper().replace(" ", "") == "NUMERIC(12,2)")
    numeric_5_4 = sum(1 for data in schema.values() for c in data["cols"]
                      if c[1].upper().replace(" ", "") == "NUMERIC(5,4)")

    header_rules = [
        (re.compile(r"^\| Tables \| (\d+) \|$"), tables, "tables"),
        (re.compile(r"^\| Tables documented \| (\d+) \|$"), tables, "tables"),
        (re.compile(r"^\| Columns documented \| (\d+) \|$"), columns, "columns"),
        (re.compile(r"^\| Relationships \| (\d+) foreign keys \|$"), fks, "foreign keys"),
    ]
    prose_rules = [
        (re.compile(r"(\d+) tables and (\d+) columns"), (tables, columns), "tables and columns", 0),
        (re.compile(r"(\d+) foreign keys"), (fks,), "foreign keys", 0),
        (re.compile(r"(\d+) relationships"), (len(edges),), "relationships", 0),
        (re.compile(r"(\d+) named check constraints"), (named_checks,), "named check constraints", 0),
        (re.compile(r"(\d+) named index"), (named_indexes,), "named index and unique-constraint rows", 0),
        (re.compile(r"(\d+) NUMERIC\(12,2\)"), (numeric_12_2,), "NUMERIC(12,2) columns", 0),
        (re.compile(r"(\d+) NUMERIC\(5,4\)"), (numeric_5_4,), "NUMERIC(5,4) columns", 0),
        # A bare "N columns" is only a package claim when the number is large;
        # smaller ones describe a single table.
        (re.compile(r"(\d+) columns"), (columns,), "columns", 100),
    ]
    for rel, lines in lines_by_file.items():
        for number, line in enumerate(lines, 1):
            for pattern, expected, label in header_rules:
                match = pattern.search(line)
                if not match:
                    continue
                stated = int(match.group(1))
                if stated != expected:
                    problem(rel, number, "counts", f"header states {stated} {label}, the schema has {expected}")
                else:
                    count("counts")
            for pattern, expected, label, floor in prose_rules:
                match = pattern.search(line)
                if not match:
                    continue
                stated = [int(group) for group in match.groups()]
                if floor and stated[0] < floor:
                    continue
                if stated != list(expected):
                    shown = " and ".join(str(value) for value in stated)
                    actual = " and ".join(str(value) for value in expected)
                    problem(rel, number, "counts",
                            f"prose states {shown} {label}, the documents hold {actual}")
                else:
                    count("counts")
    return {
        "tables": tables,
        "columns": columns,
        "fks": fks,
        "named_checks": named_checks,
        "named_indexes": named_indexes,
        "numeric_12_2": numeric_12_2,
        "numeric_5_4": numeric_5_4,
        "edges": len(edges),
    }


def check_renderer(root, lines_by_file):
    size = png_size(root)
    if size is None:
        problem(PNG, 1, "renderer", "is not a readable PNG")
        return
    width, height = size
    versions = []
    scales = {}
    for rel in RENDERER_DOCS:
        for number, line in enumerate(lines_by_file[rel], 1):
            for match in re.finditer(r"@mermaid-js/mermaid-cli@([0-9][0-9.]*)", line):
                versions.append((rel, number, match.group(1)))
            for match in re.finditer(r"-s (\d+)", line):
                scales.setdefault(rel, []).append((number, int(match.group(1))))
            for match in re.finditer(r"at (\d+)x scale", line):
                scales.setdefault(rel, []).append((number, int(match.group(1))))
            if re.search(r"-w \d+", line) and not re.search(r"reject|old\b|removed", line, re.I):
                problem(rel, number, "renderer",
                        "the recipe uses `-w`, which the pinned CLI version does not support")
            for match in re.finditer(r"\b(\d{3,5})\s*(?:by|x|\u00d7)\s*(\d{3,5})\b", line):
                stated = (int(match.group(1)), int(match.group(2)))
                if stated != (width, height):
                    problem(rel, number, "renderer",
                            f"states the image as {stated[0]} by {stated[1]}; ERD.png is {width} by {height}")
                else:
                    count("renderer")
    distinct = sorted({version for _rel, _line, version in versions})
    if len(distinct) > 1:
        for rel, number, version in versions:
            problem(rel, number, "renderer",
                    f"cites Mermaid CLI {version}; the package cites {', '.join(distinct)}")
    elif versions:
        count("renderer")
    for rel, entries in scales.items():
        values = sorted({value for _line, value in entries})
        if len(values) > 1:
            for number, value in entries:
                problem(rel, number, "renderer",
                        f"states scale {value}; the same document also states {values}")


def check_tokens(schema, lines_by_file):
    for rel, lines in lines_by_file.items():
        for number, line in enumerate(lines, 1):
            if TOKEN_CONTEXT.search(line) and FORBIDDEN_TOKEN_LIFETIMES.search(line):
                if "idle" in line.lower() and "account_token" not in line:
                    continue
                problem(rel, number, "tokens",
                        "states an account-token lifetime of an hour, a day or 24 hours")
            if re.search(r"both purposes|serves both purposes|serving both purposes", line) and rel in (SCHEMA, DICT, ERD, API):
                problem(rel, number, "tokens", "describes the account-token purpose set as two purposes")
    sites = [
        (SCHEMA, r"^### 3\.27 ", r"^### 3\.28 ", "the account_token section"),
        (DICT, r"^## 27\. ", r"^## 28\. ", "the account_token section"),
        (ERD, r"^\| A40 \|", None, "assumption A40"),
        (SCHEMA, r"^- \*\*A40\.\*\*", None, "assumption A40"),
        (REGISTER, r"^\| A-06 \|", None, "decision A-06"),
        (REGISTER, r"^\| \*\*Resolution, 9 December 2026\*\* \|", None, "the C-08 resolution", r"^### C-08 ", r"^### C-09 "),
    ]
    for site in sites:
        rel, start, end, label = site[0], site[1], site[2], site[3]
        outer = site[4:] if len(site) > 4 else ()
        lines = lines_by_file[rel]
        start_index = None
        first = 1
        if outer:
            outer_start, outer_end = find_section(lines, outer[0], outer[1])
            if outer_start:
                first = outer_start
                lines = lines[outer_start - 1:(outer_end or len(lines) + 1) - 1]
        for number, line in enumerate(lines, 1):
            if re.search(start, line):
                start_index = number
                break
        if start_index is None:
            problem(rel, 1, "tokens", f"{label} was not found, so the purpose set cannot be checked there")
            continue
        if end:
            end_index = len(lines)
            for number in range(start_index + 1, len(lines) + 1):
                if re.search(end, lines[number - 1]):
                    end_index = number
                    break
            body = "\n".join(lines[start_index - 1:end_index - 1])
        else:
            body = lines[start_index - 1]
        missing = [purpose for purpose in PURPOSES if purpose not in body]
        if missing:
            problem(rel, start_index, "tokens", f"{label} does not name {', '.join(missing)}")
        else:
            count("tokens")
    token_table = schema.get("account_token")
    if not token_table:
        problem(SCHEMA, 1, "tokens", "table `account_token` is missing")
        return
    purpose_check = [c for c in token_table["checks"] if c[0] == "ck_account_token_purpose"]
    if not purpose_check:
        problem(SCHEMA, token_table["line"], "tokens", "`ck_account_token_purpose` is missing")
    else:
        _name, expression, line = purpose_check[0]
        missing = [purpose for purpose in PURPOSES if purpose not in expression]
        if missing:
            problem(SCHEMA, line, "tokens", f"`ck_account_token_purpose` does not allow {', '.join(missing)}")
        else:
            count("tokens")
    lifetime = [c for c in token_table["checks"] if c[0] == "ck_account_token_short_lived"]
    if not lifetime:
        problem(SCHEMA, token_table["line"], "tokens", "`ck_account_token_short_lived` is missing")
    elif "15 minutes" not in lifetime[0][1]:
        problem(SCHEMA, lifetime[0][2], "tokens", "`ck_account_token_short_lived` does not enforce 15 minutes")
    else:
        count("tokens")
    stated_checks = len(token_table["checks"])
    words = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6,
             "seven": 7, "eight": 8, "nine": 9, "ten": 10}
    for rel, lines in lines_by_file.items():
        for number, line in enumerate(lines, 1):
            if "account_token" not in line:
                continue
            for match in re.finditer(r"\b(one|two|three|four|five|six|seven|eight|nine|ten|\d+) check constraints",
                                     line, re.I):
                word = match.group(1).lower()
                value = words.get(word, None)
                if value is None:
                    try:
                        value = int(word)
                    except ValueError:
                        continue
                if value != stated_checks:
                    problem(rel, number, "tokens",
                            f"states {value} check constraints on `account_token`; the schema defines {stated_checks}")
                else:
                    count("tokens")


def check_seeds(schema, dictionary, lines_by_file):
    if "language" not in schema:
        problem(SCHEMA, 1, "seeds", "table `language` is missing")
        return
    is_default = [c for c in schema["language"]["cols"] if c[0] == "is_default"]
    if not is_default:
        problem(SCHEMA, schema["language"]["line"], "seeds", "`language.is_default` is missing")
    else:
        row = lines_by_file[SCHEMA][is_default[0][3] - 1]
        if "store_setting.default_language_code" not in row:
            problem(SCHEMA, is_default[0][3], "seeds",
                    "`language.is_default` does not say it mirrors `store_setting.default_language_code`")
        elif "mirror" not in row:
            problem(SCHEMA, is_default[0][3], "seeds", "`language.is_default` does not use the word mirror")
        else:
            count("seeds")
    dictionary_default = [c for c in dictionary.get("language", {"cols": []})["cols"] if c[0] == "is_default"]
    if dictionary_default:
        row = lines_by_file[DICT][dictionary_default[0][2] - 1]
        if "store_setting.default_language_code" not in row:
            problem(DICT, dictionary_default[0][2], "seeds",
                    "`language.is_default` does not say it mirrors `store_setting.default_language_code`")
        else:
            count("seeds")
    setting = [c for c in schema.get("store_setting", {"cols": []})["cols"]
               if c[0] == "default_language_code"]
    if not setting:
        problem(SCHEMA, 1, "seeds", "`store_setting.default_language_code` is missing")
    else:
        row = lines_by_file[SCHEMA][setting[0][3] - 1]
        if "'ar'" not in row:
            problem(SCHEMA, setting[0][3], "seeds",
                    "`store_setting.default_language_code` is not seeded to 'ar'")
        else:
            count("seeds")
    for rel, lines in lines_by_file.items():
        for number, line in enumerate(lines, 1):
            if "Fallback order" not in line:
                continue
            if "language.is_default" in line:
                problem(rel, number, "seeds",
                        "the fallback order reads from `language.is_default` instead of `store_setting.default_language_code`")
            elif "store_setting.default_language_code" in line:
                count("seeds")
    for rel in (SCHEMA, DICT):
        text = "\n".join(lines_by_file[rel])
        for seed in ["('ar','العربية',true)", "('en','English',false)"]:
            if seed not in text:
                problem(rel, 1, "seeds", f"the language seed {seed} is missing")
            else:
                count("seeds")
    unique = [i for i in schema["language"]["indexes"] if i[0] == "uq_language_default"]
    if not unique:
        problem(SCHEMA, schema["language"]["line"], "seeds", "`uq_language_default` is missing")
    elif "WHERE is_default" not in unique[0][1]:
        problem(SCHEMA, unique[0][2], "seeds",
                "`uq_language_default` is not the partial index `UNIQUE (is_default) WHERE is_default`")
    else:
        count("seeds")


def check_registration(schema, entities, lines_by_file):
    found = False
    spec_start, spec_end = find_section(lines_by_file[API], r"^## 5\. ", r"^## 6\. ")
    for number in range(spec_start or 1, spec_end or len(lines_by_file[API]) + 1):
        line = lines_by_file[API][number - 1]
        if re.match(r"^\| API-001 \|", line):
            found = True
            if "password_changed_at" not in line:
                problem(API, number, "registration", "API-001 does not set `account.password_changed_at`")
            else:
                count("registration")
            break
    if not found:
        problem(API, 1, "registration", "API-001 was not found")
    in_case = False
    found = False
    for number, line in enumerate(lines_by_file[USECASES], 1):
        if re.match(r"^#+ .*UC-AA-01\b", line):
            in_case = True
            continue
        if in_case and re.match(r"^#+ .*UC-AA-0[2-9]", line):
            break
        if in_case and re.match(r"^3\. ", line):
            found = True
            if "password_changed_at = now()" not in line:
                problem(USECASES, number, "registration",
                        "UC-AA-01 step 3 does not set `password_changed_at = now()`")
            else:
                count("registration")
            break
    if not found:
        problem(USECASES, 1, "registration", "UC-AA-01 step 3 was not found")
    if "ACCOUNT" in entities:
        names = [attribute[0] for attribute in entities["ACCOUNT"]["attrs"]]
        if "password_changed_at" not in names:
            problem(ERD, entities["ACCOUNT"]["line"], "registration",
                    "the `ACCOUNT` entity has no `password_changed_at` attribute")
        else:
            count("registration")


def find_section(lines, start_pattern, end_pattern):
    start = None
    for number, line in enumerate(lines, 1):
        if re.search(start_pattern, line):
            start = number
            break
    if start is None:
        return None, None
    end = len(lines) + 1
    for number in range(start + 1, len(lines) + 1):
        if re.search(end_pattern, lines[number - 1]):
            end = number
            break
    return start, end


def check_api(lines_by_file):
    api = lines_by_file[API]
    register_start, register_end = find_section(api, r"^## 4\. ", r"^## 5\. ")
    register_rows = 0
    if register_start:
        register_rows = sum(1 for number in range(register_start, register_end)
                            if re.match(r"^\| API-\d{3} \|", api[number - 1]))
    spec_start, spec_end = find_section(api, r"^## 5\. ", r"^## 6\. ")
    spec_ids = set()
    for number in range(spec_start or 1, spec_end or len(api) + 1):
        match = re.match(r"^\| (API-\d{3}) \|", api[number - 1])
        if match:
            spec_ids.add(match.group(1))
    total = len(spec_ids)
    if register_rows != total:
        problem(API, register_start or 1, "api",
                f"the register holds {register_rows} rows and the specifications define {total} operations")
    else:
        count("api")
    headings = []
    for number, line in enumerate(api, 1):
        match = re.match(r"^### 5\.\d+ .*?\((\d+) operations?\)", line)
        if match:
            headings.append((number, int(match.group(1))))
    for index, (number, stated) in enumerate(headings):
        stop = headings[index + 1][0] if index + 1 < len(headings) else (spec_end or len(api) + 1)
        actual = sum(1 for n in range(number, stop) if re.match(r"^\| API-\d{3} \|", api[n - 1]))
        if actual != stated:
            problem(API, number, "api", f"the heading states {stated} operations; the section lists {actual}")
        else:
            count("api")
    if headings and sum(stated for _n, stated in headings) != total:
        problem(API, headings[0][0], "api",
                f"the section headings sum to {sum(s for _n, s in headings)}, the specifications define {total}")
    models = set()
    for line in lines_by_file[MODELS]:
        match = re.match(r"^\| (DM-\d+) \|", line)
        if match:
            models.add(match.group(1))
    perms = set()
    perm_start, perm_end = find_section(lines_by_file[PERMS], r"^### 7\.1 ", r"^### 7\.2 ")
    for number in range(perm_start or 1, perm_end or len(lines_by_file[PERMS]) + 1):
        match = re.match(r"^\| `([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+)` \|", lines_by_file[PERMS][number - 1])
        if match:
            perms.add(match.group(1))
    # Every code in the permission matrix catalogue must be one of the closed set.
    matrix_start, matrix_end = find_section(lines_by_file[PERM_MATRIX], r"^### 8\.2 ", r"^### 8\.3 ")
    for number in range(matrix_start or 1, matrix_end or len(lines_by_file[PERM_MATRIX]) + 1):
        match = re.match(r"^\| `([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+)` \|", lines_by_file[PERM_MATRIX][number - 1])
        if match and match.group(1) not in perms:
            problem(PERM_MATRIX, number, "api",
                    f"`{match.group(1)}` is in the catalogue but not in the closed permission set")
        elif match:
            count("api")
    errors = set()
    for line in lines_by_file[ERRORS]:
        match = re.match(r"^\| `([A-Z][A-Z0-9_]*)` \| \d{3} \|", line)
        if match:
            errors.add(match.group(1))
    tuple_re = re.compile(
        r"(\d+) operations, (\d+) modules, (\d+) models, (\d+) permission codes, (\d+) error codes"
    )
    labels = ["operations", "modules", "models", "permission codes", "error codes"]
    actual = [total, len(headings), len(models), len(perms), len(errors)]
    stated_modules = None
    for number, line in enumerate(api, 1):
        match = tuple_re.search(line)
        if not match:
            continue
        stated = [int(group) for group in match.groups()]
        if stated_modules is None:
            stated_modules = stated[1]
        for index in range(5):
            if stated[index] != actual[index]:
                problem(API, number, "api",
                        f"states {stated[index]} {labels[index]}; the package holds {actual[index]}")
            else:
                count("api")
    for rel in (API, MODELS):
        for number, line in enumerate(lines_by_file[rel], 1):
            for match in re.finditer(r"\bDM-\d+\b", line):
                if match.group(0) not in models:
                    problem(rel, number, "api",
                            f"`{match.group(0)}` is cited but not defined in the model inventory")
                else:
                    count("api")
    return {"operations": total, "models": len(models), "permissions": len(perms), "error_codes": len(errors)}


# --------------------------------------------------------------------------
# Architecture package checks
# --------------------------------------------------------------------------

METHODS = r"(?:GET|POST|PATCH|PUT|DELETE)"
HEADER_FIELD = re.compile(r"^\| ([A-Za-z][A-Za-z ]*?) \| (.+?) \|$")


def header_fields(lines):
    fields = {}
    for line in lines:
        match = HEADER_FIELD.match(line)
        if match and match.group(1) not in fields:
            fields[match.group(1)] = match.group(2).strip()
    return fields


def check_version(lines_by_file):
    overview = header_fields(lines_by_file[OVERVIEW])
    version = overview.get("Version")
    package = overview.get("Package")
    if not version or not package:
        problem(OVERVIEW, 1, "version", "the overview does not state a Version and a Package in its header")
        return
    if not package.endswith("v" + version):
        problem(OVERVIEW, 1, "version",
                f"the header states package {package!r} and version {version!r}, which do not agree")
    else:
        count("version")
    intro = None
    # A package version may carry a patch number, as 1.3.1 does, so the pattern
    # the overview states in section 1 is read with an optional third part.
    for number, line in enumerate(lines_by_file[OVERVIEW], 1):
        match = re.search(
            r"entry point to the ToolHub System Architecture Design Package v([0-9]+\.[0-9]+(?:\.[0-9]+)?)",
            line)
        if match:
            intro = (number, match.group(1))
            break
    if intro is None:
        problem(OVERVIEW, 1, "version", "the overview does not name its own package version in section 1")
    elif intro[1] != version:
        problem(OVERVIEW, intro[0], "version",
                f"section 1 calls the package v{intro[1]} while the header says v{version}")
    else:
        count("version")
    for rel in ARCH_DOCS:
        if rel == OVERVIEW:
            continue
        fields = header_fields(lines_by_file[rel])
        if fields.get("Version") != version:
            problem(rel, 1, "version",
                    f"the header states version {fields.get('Version')!r}; the package is at {version!r}")
        elif fields.get("Package") != package:
            problem(rel, 1, "version",
                    f"the header states package {fields.get('Package')!r}; the package is {package!r}")
        else:
            count("version")
    # The contract package is not the architecture package, so its version is
    # its own; what must hold is that its five documents agree with each other
    # and that each header's package string carries the version it states.
    api_version = None
    for rel in API_DOCS:
        fields = header_fields(lines_by_file[rel])
        stated = fields.get("Version")
        api_package = fields.get("Package")
        if not stated or not api_package:
            problem(rel, 1, "version", "the header does not state a Package and a Version")
            continue
        if not api_package.endswith("v" + stated):
            problem(rel, 1, "version",
                    f"the header states package {api_package!r} and version {stated!r}, which do not agree")
            continue
        if api_version is None:
            api_version = stated
        if stated != api_version:
            problem(rel, 1, "version",
                    f"the header states version {stated!r}; the contract package is at {api_version!r}")
            continue
        count("version")


def check_decisions(lines_by_file):
    lines = lines_by_file[DECISIONS]
    sections = []
    for number, line in enumerate(lines, 1):
        match = re.match(r"^## (AD-\d+) ", line)
        if match:
            sections.append((number, match.group(1)))
    stated = header_fields(lines)["Records"]
    match = re.match(r"(\d+) decision records?$", stated or "")
    if not match:
        problem(DECISIONS, 1, "decisions", f"the header does not state a record count ({stated!r})")
        return
    if int(match.group(1)) != len(sections):
        problem(DECISIONS, 1, "decisions",
                f"the header states {match.group(1)} records; the document defines {len(sections)}")
    else:
        count("decisions")
    index_start, index_end = find_section(lines, r"^## 2\. Index", r"^## 3\. ")
    indexed = {}
    for number in range(index_start or 1, index_end or len(lines) + 1):
        row = cells(lines[number - 1])
        if row and re.match(r"^AD-\d+$", row[0]):
            indexed[row[0]] = number
    defined = {record for _number, record in sections}
    for record, number in indexed.items():
        if record not in defined:
            problem(DECISIONS, number, "decisions", f"the index lists {record}, which has no record")
        else:
            count("decisions")
    for number, record in sections:
        if record not in indexed:
            problem(DECISIONS, number, "decisions", f"{record} is defined but missing from the index")
        else:
            count("decisions")


def check_diagram_tables(schema, lines_by_file):
    lines = lines_by_file[DIAGRAMS]
    start, end = find_section(lines, r"^## Diagram 4:", r"^## Diagram 5:")
    if not start:
        problem(DIAGRAMS, 1, "diagram-tables", "Diagram 4 was not found")
        return
    named = []
    for number in range(start, end):
        line = lines[number - 1]
        match = re.search(r'\["(.*?)\"\]', line)
        if not match or "<br/>" not in match.group(1):
            continue
        parts = [part.strip() for part in re.split(r"<br/>|,", match.group(1))]
        for part in parts[1:]:
            if re.match(r"^[a-z][a-z_]*$", part):
                named.append((number, part))
    seen = {table for _number, table in named}
    for table in schema:
        if table not in seen:
            problem(DIAGRAMS, start, "diagram-tables", f"Diagram 4 does not name the table {table!r}")
        else:
            count("diagram-tables")
    for number, table in named:
        if table not in schema:
            problem(DIAGRAMS, number, "diagram-tables",
                    f"Diagram 4 names {table!r}, which is not a table in the schema inventory")


def check_endpoint_map(lines_by_file):
    contract = lines_by_file[API]
    start, end = find_section(contract, r"^## 4\. ", r"^## 5\. ")
    defined = set()
    for number in range(start or 1, end or len(contract) + 1):
        row = cells(contract[number - 1])
        if len(row) >= 3 and re.match(r"^API-\d{3}$", row[0]) and re.match("^" + METHODS + "$", row[1]):
            defined.add((row[1], untick(row[2])))
    arch = lines_by_file[ARCH_API]
    start, end = find_section(arch, r"^## 9\. ", r"^## 10\. ")
    if not start:
        problem(ARCH_API, 1, "endpoint-map", "section 9 of the endpoint map was not found")
        return
    mapped = set()
    rows = 0
    for number in range(start, end):
        row = cells(arch[number - 1])
        if len(row) < 2:
            continue
        if not re.match("^" + METHODS + r"(, " + METHODS + ")*$", row[0]):
            continue
        path = untick(row[1])
        if not path or not re.match(r"^[a-z0-9{}/_-]+/$", path):
            continue
        rows += 1
        for method in [part.strip() for part in row[0].split(",")]:
            mapped.add((method, path))
    for pair in sorted(defined - mapped):
        problem(ARCH_API, start, "endpoint-map",
                f"{pair[0]} {pair[1]} is in the approved contract but not in the endpoint map")
    for pair in sorted(mapped - defined):
        problem(ARCH_API, start, "endpoint-map",
                f"{pair[0]} {pair[1]} is in the endpoint map but not in the approved contract")
    for pair in sorted(defined & mapped):
        count("endpoint-map")
    stated = None
    for number in range(start, end):
        match = re.search(r"(\d+) operations across nine modules, in (\d+) rows", arch[number - 1])
        if match:
            stated = (number, int(match.group(1)), int(match.group(2)))
            break
    if stated is None:
        problem(ARCH_API, start, "endpoint-map", "the map does not state its operation and row counts")
    elif stated[1] != len(mapped) or stated[2] != rows:
        problem(ARCH_API, stated[0], "endpoint-map",
                f"the map states {stated[1]} operations in {stated[2]} rows; it holds {len(mapped)} in {rows}")
    else:
        count("endpoint-map")


def check_mapping_fks(schema, lines_by_file):
    lines = lines_by_file[MAPPING]
    total_fks = sum(1 for data in schema.values() for column in data["cols"] if column[2])
    stated = None
    for number, line in enumerate(lines, 1):
        match = re.search(r"(\d+) of the (\d+) foreign keys cross a module boundary", line)
        if match:
            stated = (number, int(match.group(1)), int(match.group(2)))
            break
    if stated is None:
        problem(MAPPING, 1, "mapping-fks", "the cross-module foreign-key paragraph was not found")
        return
    if stated[2] != total_fks:
        problem(MAPPING, stated[0], "mapping-fks",
                f"the paragraph counts {stated[2]} foreign keys in total; the schema has {total_fks}")
    else:
        count("mapping-fks")
    cited = []
    for number in range(stated[0], len(lines) + 1):
        row = cells(lines[number - 1])
        if len(row) < 4 or not row[0].startswith("`"):
            if cited:
                break
            continue
        name = untick(row[0])
        if "." not in name:
            break
        cited.append((number, name))
    if len(cited) != stated[1]:
        problem(MAPPING, stated[0], "mapping-fks",
                f"the paragraph states {stated[1]} cross-module foreign keys; the list holds {len(cited)}")
    else:
        count("mapping-fks")
    for number, name in cited:
        table, column = name.split(".", 1)
        data = schema.get(table)
        if data is None:
            problem(MAPPING, number, "mapping-fks", f"{name} cites a table that is not in the schema")
            continue
        match = [entry for entry in data["cols"] if entry[0] == column]
        if not match:
            problem(MAPPING, number, "mapping-fks", f"{name} cites a column that is not in the schema")
        elif not match[0][2]:
            problem(MAPPING, number, "mapping-fks", f"{name} is not a foreign key in the schema")
        else:
            count("mapping-fks")


MERMAID_OPENERS = ("subgraph", "alt", "loop", "opt", "par", "critical", "break", "rect", "box")


def check_mermaid(lines_by_file):
    """Every Mermaid block opens and closes its blocks.

    A full parse needs the renderer; the failure this catches is the common one,
    an `alt` or a `subgraph` without its `end`, which the renderer rejects and a
    reader does not notice.
    """
    for rel, lines in lines_by_file.items():
        in_block = False
        depth = 0
        start = 0
        for number, line in enumerate(lines, 1):
            stripped = line.strip()
            if stripped == "```mermaid":
                in_block = True
                depth = 0
                start = number
                continue
            if in_block and stripped == "```":
                in_block = False
                if depth != 0:
                    problem(rel, start, "mermaid",
                            f"the Mermaid block opens {depth} block(s) more than it closes")
                else:
                    count("mermaid")
                continue
            if not in_block:
                continue
            head = stripped.split(" ")[0].split("[")[0].split("(")[0]
            if head in MERMAID_OPENERS:
                depth += 1
            elif stripped == "end":
                depth -= 1
                if depth < 0:
                    problem(rel, number, "mermaid", "an `end` closes a block that was never opened")
                    depth = 0


def check_status(lines_by_file):
    """Both approved packages state one approval, and no document still says Pending Review."""
    if "Approved" not in (header_fields(lines_by_file[OVERVIEW]).get("Status") or ""):
        problem(OVERVIEW, 1, "status", "the overview states no approval in its header")
    else:
        count("status")
    for rel in ARCH_DOCS + USE_CASE_DOCS + DATABASE_DOCS:
        status = header_fields(lines_by_file[rel]).get("Status") or ""
        if not status:
            problem(rel, 1, "status", "the header states no Status")
        elif "Pending" in status or "Approved" not in status:
            problem(rel, 1, "status", f"the header still reads {status!r}")
        elif "10 December 2026" not in status:
            problem(rel, 1, "status", f"the header states an approval without its date ({status!r})")
        else:
            count("status")
        for number, line in enumerate(lines_by_file[rel], 1):
            if re.match(r"^\*\*(Package|Document) status: .*Pending", line):
                problem(rel, number, "status", "the closing status line still says Pending Review")
            elif re.match(r"^\*\*(Package|Document) status: ", line):
                count("status")
            if line.startswith(">") and "Status note" in line:
                if "Pending" in line:
                    problem(rel, number, "status", "the status note still says Pending Review")
                else:
                    count("status")


def check_permissions(lines_by_file):
    """The catalogue and the approved closed set name exactly the same codes."""
    approved = set()
    start, end = find_section(lines_by_file[PERMS], r"^### 7\.1 ", r"^### 7\.2 ")
    for number in range(start or 1, end or len(lines_by_file[PERMS]) + 1):
        match = re.match(r"^\| `([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+)` \|", lines_by_file[PERMS][number - 1])
        if match:
            approved.add(match.group(1))
    if not approved:
        problem(PERMS, 1, "permissions", "section 7.1 defines no permission code")
        return
    catalogue = {}
    start, end = find_section(lines_by_file[PERM_MATRIX], r"^### 8\.2 ", r"^### 8\.3 ")
    for number in range(start or 1, end or len(lines_by_file[PERM_MATRIX]) + 1):
        match = re.match(r"^\| `([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+)` \|", lines_by_file[PERM_MATRIX][number - 1])
        if match:
            catalogue[match.group(1)] = number
    for code, number in catalogue.items():
        if code not in approved:
            problem(PERM_MATRIX, number, "permissions", f"`{code}` is catalogued but not in the approved set")
        else:
            count("permissions")
    for code in sorted(approved):
        if code not in catalogue:
            problem(PERM_MATRIX, 1, "permissions", f"the approved code `{code}` is missing from the catalogue")
        else:
            count("permissions")
    for number, line in enumerate(lines_by_file[PERM_MATRIX], 1):
        match = re.search(r"closed set is (\d+) codes?", line)
        if not match:
            continue
        if int(match.group(1)) != len(approved):
            problem(PERM_MATRIX, number, "permissions",
                    f"states {match.group(1)} codes; the approved set holds {len(approved)}")
        else:
            count("permissions")


def check_schema_revision(lines_by_file):
    """Every dependency row cites the database schema at its current revision."""
    match = re.match(r"(\d+)", header_fields(lines_by_file[SCHEMA]).get("Revision") or "")
    if not match:
        problem(SCHEMA, 1, "schema-revision", "the schema header states no revision number")
        return
    current = match.group(1)
    # A dependency row may cite a section instead of a revision; what must never
    # happen is a row that names a revision other than the current one. Each
    # package also has to carry the citation somewhere, so a bump cannot leave
    # both packages silent.
    cited_in = {"architecture": 0, "use case": 0}
    for rel in ARCH_DOCS + USE_CASE_DOCS:
        if rel == CHANGEMAP:
            continue
        package = "architecture" if rel in ARCH_DOCS else "use case"
        for number, line in enumerate(lines_by_file[rel], 1):
            if not re.match(r"^\| (Depends on|Source|Baseline) \|", line):
                continue
            if "database-schema.md" not in line:
                continue
            for number_cited in re.findall(r"revision (\d+)", line):
                if number_cited != current:
                    problem(rel, number, "schema-revision",
                            f"cites revision {number_cited}; the schema is at revision {current}")
                else:
                    cited_in[package] += 1
                    count("schema-revision")
    for package, found in cited_in.items():
        if not found:
            problem(SCHEMA, 1, "schema-revision",
                    f"no document of the {package} package cites the current revision {current}")
        else:
            count("schema-revision")


def check_format(root, lines_by_file):
    for rel, lines in lines_by_file.items():
        with open(os.path.join(root, rel), "rb") as handle:
            raw = handle.read()
        if not raw.endswith(b"\n"):
            problem(rel, len(lines), "format", "the file does not end with a newline")
        else:
            count("format")
        if b"\r\n" in raw:
            problem(rel, 1, "format", "the file uses CRLF line endings")
        for number, line in enumerate(lines, 1):
            if line != line.rstrip():
                problem(rel, number, "format", "trailing whitespace")
            if "\t" in line:
                problem(rel, number, "format", "tab character")


# --------------------------------------------------------------------------

def main():
    parser = argparse.ArgumentParser(description="Check the ToolHub documentation package against itself.")
    parser.add_argument("--root", default=os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    parser.add_argument("--list-checks", action="store_true")
    parser.add_argument("--quiet", action="store_true")
    options = parser.parse_args()
    root = os.path.abspath(options.root)

    if options.list_checks:
        for name, description in CHECKS:
            print(f"{name}: {description}")
        return 0

    lines_by_file = {rel: read(root, rel) for rel in markdown_files(root)}
    schema = parse_schema(lines_by_file[SCHEMA])
    dictionary = parse_dictionary(lines_by_file[DICT])
    entities, edges = parse_erd(lines_by_file[ERD])

    check_schema_dictionary(schema, dictionary)
    check_erd_schema(schema, entities)
    check_names(schema, lines_by_file)
    counts = check_counts(schema, edges, lines_by_file)
    check_renderer(root, lines_by_file)
    check_tokens(schema, lines_by_file)
    check_seeds(schema, dictionary, lines_by_file)
    check_registration(schema, entities, lines_by_file)
    api = check_api(lines_by_file)
    check_version(lines_by_file)
    check_decisions(lines_by_file)
    check_diagram_tables(schema, lines_by_file)
    check_endpoint_map(lines_by_file)
    check_mapping_fks(schema, lines_by_file)
    check_mermaid(lines_by_file)
    check_status(lines_by_file)
    check_permissions(lines_by_file)
    check_schema_revision(lines_by_file)
    check_format(root, lines_by_file)

    if not options.quiet:
        print(f"check-docs: {root}")
        print(f"  tables {counts['tables']}, columns {counts['columns']}, foreign keys {counts['fks']}, "
              f"ERD relationships {counts['edges']}, named check constraints {counts['named_checks']}, "
              f"named index and unique rows {counts['named_indexes']}, "
              f"NUMERIC(12,2) {counts['numeric_12_2']}, NUMERIC(5,4) {counts['numeric_5_4']}")
        print(f"  operations {api['operations']}, models {api['models']}, "
              f"permission codes {api['permissions']}, error codes {api['error_codes']}")
        failed = {entry[2] for entry in problems}
        for name, description in CHECKS:
            verified = checked.get(name, 0)
            print(f"  [{'FAIL' if name in failed else 'pass'}] {name} ({verified} verified): {description}")

    if problems:
        print(f"\nFAIL: {len(problems)} problem(s)")
        for rel, line, check, message in sorted(problems):
            print(f"{rel}:{line}: [{check}] {message}")
        return 1
    print("\nPASS: every check passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
