#!/usr/bin/env python3
"""Turn data/totus.xlsx into src/data/totus.json.

Every formula must match one of the shapes below. Anything else aborts the run,
so a changed spreadsheet cannot be silently mis-encoded.
"""
import hashlib
import json
import re
import sys
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "data" / "totus.xlsx"
OUTPUT = ROOT / "src" / "data" / "totus.json"

CATEGORY_TITLE = re.compile(r"^TASK \((.+) – (\d+)/100\)$")
XP_FORMULA = re.compile(
    r'^=IFERROR\(ROUNDDOWN\(MAX\(0,(\d+)/(\d+)\*\(\(SUBSTITUTE\(B(\d+),"M","000000"\)-(\d+)\)\)\),0\),0\)$'
)
HYPERLINK = re.compile(r'^=HYPERLINK\("([^"]+)",\s*"[^"]*"\)$')
SKILL = re.compile(r"^Maxed the (\w+) XP counter with 200M XP$")


class Unrecognized(Exception):
    pass


def check(condition, message):
    if not condition:
        raise Unrecognized(message)


def make_id(prefix, *parts):
    """Ids come from text, not row numbers, so inserted rows do not move progress."""
    digest = hashlib.sha1("\x1f".join(parts).encode("utf-8")).hexdigest()
    return f"{prefix}_{digest[:12]}"


def rows_between(first, last):
    return list(range(first, last + 1))


def proof_url(ws, row):
    cell = ws[f"G{row}"]
    if isinstance(cell.value, str) and cell.value.startswith("="):
        match = HYPERLINK.match(cell.value)
        check(match, f"G{row}: unrecognized formula {cell.value}")
        return match[1]
    link = cell.hyperlink
    if link is None or not link.target:
        return None
    return f"{link.target}#{link.location}" if link.location else link.target


def parse_task(ws, row, dropdown_options, number_rows):
    value = ws[f"B{row}"].value
    text = ws[f"C{row}"].value
    hours = ws[f"F{row}"].value
    check(isinstance(text, str), f"C{row}: expected task text")

    if row in dropdown_options:
        options = dropdown_options[row]
        skill = SKILL.match(text)
        check(skill, f"C{row}: expected a skill XP row")
        task = {
            "type": "dropdown",
            "options": options,
            "completeValue": options[-1],
            "skill": skill[1],
        }
        if isinstance(hours, str):
            match = XP_FORMULA.match(hours)
            check(match and int(match[3]) == row, f"F{row}: unrecognized XP formula {hours}")
            k, divisor, offset = int(match[1]), int(match[2]), int(match[4])
            task["hours"] = k
            task["xp"] = {"k": k, "divisor": divisor, "offset": offset}
        else:
            check(hours == 0, f"F{row}: hardcoded XP hours other than 0")
            task["hours"] = 0
        return task

    check(isinstance(hours, (int, float)), f"F{row}: expected numeric hours, got {hours!r}")
    if row in number_rows:
        return {"type": "number", "hours": hours}
    check(value is None or isinstance(value, bool), f"B{row}: expected a checkbox, got {value!r}")
    task = {"type": "checkbox", "hours": hours}
    if value is None:
        task["blankInSheet"] = True
    return task


def child_range(formula, row):
    """Return (rows, extra) for a group's FINISHED formula."""
    match = re.match(r"^=COUNTIF\(B(\d+):B(\d+),TRUE\)=ROWS\(B(\d+):B(\d+)\)$", formula)
    if match:
        check(match.group(1, 2) == match.group(3, 4), f"A{row}: ranges differ")
        return rows_between(int(match[1]), int(match[2])), None

    # Checkboxes plus one numeric target (collection log).
    match = re.match(
        r"^=AND\(COUNTIF\(B(\d+):B(\d+),TRUE\)=ROWS\(B(\d+):B(\d+)\),B(\d+)=(\d+)\)$", formula
    )
    if match:
        check(match.group(1, 2) == match.group(3, 4), f"A{row}: ranges differ")
        number_row = int(match[5])
        return rows_between(int(match[1]), int(match[2])) + [number_row], (
            "number",
            number_row,
            int(match[6]),
        )

    # One checkbox plus a block of dropdowns (XP trackers).
    match = re.match(
        r'^=AND\(COUNTIF\(B(\d+):B(\d+),"(\w+)"\)=ROWS\(B(\d+):B(\d+)\),B(\d+)=TRUE\)$', formula
    )
    if match:
        check(match.group(1, 2) == match.group(4, 5), f"A{row}: ranges differ")
        box = int(match[6])
        return [box] + rows_between(int(match[1]), int(match[2])), ("dropdown", box, match[3])

    raise Unrecognized(f"A{row}: unrecognized FINISHED formula {formula}")


def hours_rule(raw, row, children, extra):
    """Encode a group's hours formula as lists of child rows.

    finished: rows summed once the group is finished
    partial:  rows summed (checked ones only) while unfinished
    always:   rows whose hours are added while unfinished regardless of checks
    """
    if raw == 0:
        return {"type": "constant", "hours": 0}
    check(isinstance(raw, str), f"F{row}: unrecognized hours value {raw!r}")
    formula = raw.replace("$", "")

    match = re.match(
        r"^=IF\(A(\d+),SUM\(F(\d+):F(\d+)\),SUMIF\(B(\d+):B(\d+),TRUE,F(\d+):F(\d+)\)\)$", formula
    )
    if match:
        a, s1, s2, b1, b2, f1, f2 = map(int, match.groups())
        check(a == row and f1 == b1, f"F{row}: misaligned references")
        # SUMIF takes its shape from the criteria range, not the sum range.
        partial = rows_between(b1, b2)
        finished = rows_between(s1, s2)
        check(set(finished + partial) <= set(children), f"F{row}: refers outside its group")
        return {"type": "sum", "finished": finished, "partial": partial, "always": []}

    match = re.match(r"^=SUMIF\(B(\d+):B(\d+),TRUE,F\1:F\2\)\+F(\d+)$", formula)
    if match and extra and extra[0] == "number":
        number_row = int(match[3])
        check(number_row == extra[1], f"F{row}: unexpected added cell")
        boxes = [r for r in children if r != number_row]
        return {"type": "sum", "finished": boxes + [number_row], "partial": boxes, "always": [number_row]}

    match = re.match(
        r"^=IF\(A(\d+),SUM\(F(\d+):F(\d+)\),SUMIF\(B(\d+),TRUE,F\4\)\+SUM\(F(\d+):F(\d+)\)\)$", formula
    )
    if match and extra and extra[0] == "dropdown":
        a, s1, s2, box, d1, d2 = map(int, match.groups())
        check(a == row and box == extra[1], f"F{row}: misaligned references")
        check(rows_between(s1, s2) == children, f"F{row}: finished range differs from children")
        return {"type": "sum", "finished": children, "partial": [box], "always": rows_between(d1, d2)}

    raise Unrecognized(f"F{row}: unrecognized hours formula {raw}")


def standalone_hours(raw, row):
    if raw == 0:
        return 0
    match = re.match(r"^=IF\(\$?A\$?(\d+),(\d+),0\)$", str(raw))
    check(match and int(match[1]) == row, f"F{row}: unrecognized standalone hours {raw!r}")
    return int(match[2])


def extract(path):
    workbook = openpyxl.load_workbook(path)
    ws = workbook["Tasks and points"]

    dropdown_options, number_rows = {}, set()
    for validation in ws.data_validations.dataValidation:
        for cells in validation.sqref.ranges:
            for r in range(cells.min_row, cells.max_row + 1):
                if validation.type == "list":
                    dropdown_options[r] = validation.formula1.strip('"').split(",")
                elif validation.type == "decimal":
                    number_rows.add(r)

    categories, consumed, ids = [], set(), set()

    def unique(identifier):
        check(identifier not in ids, f"duplicate id {identifier}: two items share the same text")
        ids.add(identifier)
        return identifier

    category = None
    for row in range(1, ws.max_row + 1):
        if row in consumed:
            continue
        a, b = ws[f"A{row}"].value, ws[f"B{row}"].value

        if a == "FINISHED?":
            match = CATEGORY_TITLE.match(b)
            check(match, f"B{row}: unrecognized category header {b!r}")
            category = {
                "id": unique(make_id("c", match[1])),
                "row": row,
                "name": match[1],
                "points": int(match[2]),
                "groups": [],
            }
            categories.append(category)
            continue

        # Rows above the first category are the summary header and introduction.
        if category is None:
            continue
        if a is None and b is None and ws[f"C{row}"].value is None:
            continue
        check(isinstance(b, str), f"B{row}: expected a title")
        group_id = unique(make_id("g", category["name"], b))
        group = {"id": group_id, "row": row, "title": b, "proofUrl": proof_url(ws, row)}

        if isinstance(a, bool):
            # A single item whose own checkbox sits in column A.
            hours = standalone_hours(ws[f"F{row}"].value, row)
            task = {
                "id": unique(make_id("t", category["name"], b, b)),
                "row": row,
                "text": b,
                "type": "checkbox",
                "hours": hours,
            }
            group.update(
                kind="standalone",
                completionRule={"type": "all-complete"},
                hoursRule={"type": "fixed", "hours": hours},
                children=[task],
            )
        else:
            check(isinstance(a, str) and a.startswith("="), f"A{row}: unexpected value {a!r}")
            children, extra = child_range(a, row)
            tasks = {}
            for child in children:
                check(child not in consumed, f"row {child}: belongs to two groups")
                consumed.add(child)
                task = parse_task(ws, child, dropdown_options, number_rows)
                task = {
                    "id": unique(make_id("t", category["name"], b, ws[f"C{child}"].value)),
                    "row": child,
                    "text": ws[f"C{child}"].value,
                    **task,
                }
                if extra and extra[0] == "number" and child == extra[1]:
                    check(task["type"] == "number", f"B{child}: expected a numeric input")
                    task["target"] = extra[2]
                if extra and extra[0] == "dropdown" and task["type"] == "dropdown":
                    check(task["completeValue"] == extra[2], f"B{child}: unexpected complete value")
                tasks[child] = task

            rule = hours_rule(ws[f"F{row}"].value, row, children, extra)
            if rule["type"] == "sum":
                for key in ("finished", "partial", "always"):
                    rule[key] = [tasks[r]["id"] for r in rule[key]]
            group.update(
                kind="group",
                completionRule={"type": "all-complete"},
                hoursRule=rule,
                children=[tasks[r] for r in children],
            )
        category["groups"].append(group)

    # Nothing with task text may be left outside a group.
    grouped = {t["row"] for c in categories for g in c["groups"] for t in g["children"]}
    orphans = [r for r in range(1, ws.max_row + 1) if ws[f"C{r}"].value is not None and r not in grouped]
    check(not orphans, f"tasks outside any group: {orphans}")
    check(sum(c["points"] for c in categories) == 100, "category weights do not add to 100")
    for c in categories:
        check(len(c["groups"]) == c["points"], f"{c['name']}: {len(c['groups'])} headings, weight {c['points']}")

    return {"sheet": ws.title, "categories": categories}


def main():
    try:
        data = extract(SOURCE)
    except Unrecognized as error:
        sys.exit(f"extract failed: {error}")

    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")

    groups = [g for c in data["categories"] for g in c["groups"]]
    tasks = [t for g in groups for t in g["children"]]
    print(
        f"{len(data['categories'])} categories, "
        f"{sum(g['kind'] == 'group' for g in groups)} groups, "
        f"{sum(g['kind'] == 'standalone' for g in groups)} standalone, "
        f"{len(tasks)} tasks, {sum(t['hours'] for t in tasks):g} hours"
    )
    print("blank checkboxes at rows:", [t["row"] for t in tasks if t.get("blankInSheet")])
    print("groups without a proof link:", [g["row"] for g in groups if not g["proofUrl"]])


if __name__ == "__main__":
    main()
