#!/usr/bin/env python3
"""Independent check of the app's rules against the spreadsheet's own formulas.

Evaluates the formula strings in data/totus.xlsx for several input states and
writes the results to tests/fixtures/sheet-expected.json. This deliberately
shares no code with extract.py or the TypeScript rules engine.

The saved (all-unchecked) state is also compared with the values the
spreadsheet application cached in the file.
"""
import json
import math
import random
import re
import sys
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "data" / "totus.xlsx"
OUTPUT = ROOT / "tests" / "fixtures" / "sheet-expected.json"

TOKEN = re.compile(r'\s*("(?:[^"]*)"|\$?[A-G]\$?\d+(?::\$?[A-G]\$?\d+)?|[A-Z]+(?=\()|TRUE|FALSE|\d+|[=+\-*/(),])')


class CellError(Exception):
    pass


class Sheet:
    def __init__(self, ws, inputs):
        self.ws = ws
        self.inputs = inputs
        self.cache = {}

    def value(self, ref):
        if ref in self.inputs:
            return self.inputs[ref]
        if ref not in self.cache:
            raw = self.ws[ref].value
            if isinstance(raw, str) and raw.startswith("="):
                self.cache[ref] = Parser(self, raw[1:]).parse()
            else:
                self.cache[ref] = raw
        return self.cache[ref]


def split_ref(ref):
    match = re.match(r"([A-G])(\d+)", ref)
    return match[1], int(match[2])


def expand(text):
    first, _, last = text.replace("$", "").partition(":")
    column, start = split_ref(first)
    end = split_ref(last)[1] if last else start
    return [f"{column}{r}" for r in range(start, end + 1)]


def number(x):
    if x is None:
        return 0
    if isinstance(x, str):
        try:
            return float(x)
        except ValueError:
            raise CellError(x)
    return x


def matches(value, criterion):
    if isinstance(criterion, bool):
        return value is criterion
    return value == criterion


class Parser:
    def __init__(self, sheet, formula):
        self.sheet = sheet
        self.tokens = TOKEN.findall(formula)
        if "".join(self.tokens) != re.sub(r'\s+(?=(?:[^"]*"[^"]*")*[^"]*$)', "", formula):
            sys.exit(f"cannot tokenize: {formula}")
        self.i = 0

    def peek(self):
        return self.tokens[self.i] if self.i < len(self.tokens) else None

    def take(self):
        self.i += 1
        return self.tokens[self.i - 1]

    def parse(self):
        return self.comparison()

    def comparison(self):
        left = self.additive()
        if self.peek() == "=":
            self.take()
            right = self.additive()
            return type(left) is bool and left is right if isinstance(right, bool) else left == right
        return left

    def additive(self):
        left = self.term()
        while self.peek() in ("+", "-"):
            op = self.take()
            right = self.term()
            left = number(left) + number(right) if op == "+" else number(left) - number(right)
        return left

    def term(self):
        left = self.atom()
        while self.peek() in ("*", "/"):
            op = self.take()
            right = self.atom()
            left = number(left) * number(right) if op == "*" else number(left) / number(right)
        return left

    def atom(self):
        token = self.take()
        if token == "(":
            inner = self.comparison()
            self.take()
            return inner
        if token.startswith('"'):
            return token[1:-1]
        if token in ("TRUE", "FALSE"):
            return token == "TRUE"
        if token.isdigit():
            return int(token)
        if self.peek() == "(":
            return self.call(token)
        refs = expand(token)
        if ":" in token:
            return refs
        return self.sheet.value(refs[0])

    def skip_argument(self):
        depth = 0
        while not (depth == 0 and self.peek() in (",", ")")):
            token = self.take()
            depth += {"(": 1, ")": -1}.get(token, 0)

    def arguments(self):
        self.take()  # "("
        args = []
        while self.peek() != ")":
            args.append(self.comparison())
            if self.peek() == ",":
                self.take()
        self.take()
        return args

    def call(self, name):
        if name == "IFERROR":
            self.take()
            start = self.i
            try:
                result = self.comparison()
            except CellError:
                self.i = start
                self.skip_argument()
                self.take()
                result = self.comparison()
                self.take()
                return result
            self.take()
            self.skip_argument()
            self.take()
            return result

        # SUMIF needs its ranges as references, so note them before evaluating.
        sumif_refs = (self.tokens[self.i + 1], self.tokens[self.i + 5]) if name == "SUMIF" else None
        args = self.arguments()
        value = self.sheet.value
        if name == "IF":
            return args[1] if args[0] else args[2]
        if name == "AND":
            return all(args)
        if name == "ROWS":
            return len(args[0])
        if name == "COUNTIF":
            return sum(matches(value(r), args[1]) for r in args[0])
        if name == "SUM":
            return sum(sum(number(value(r)) for r in a) if isinstance(a, list) else number(a) for a in args)
        if name == "SUMIF":
            # The shape comes from the criteria range; the sum range gives only the start.
            criteria = expand(sumif_refs[0])
            column, first = split_ref(sumif_refs[1].replace("$", ""))
            return sum(
                number(value(f"{column}{first + n}"))
                for n, ref in enumerate(criteria)
                if matches(value(ref), args[1])
            )
        if name == "MAX":
            return max(number(a) for a in args)
        if name == "ROUNDDOWN":
            # Spreadsheets work to 15 significant digits.
            return math.floor(float(f"{number(args[0]):.15g}"))
        if name == "SUBSTITUTE":
            return str(args[0]).replace(args[1], args[2])
        sys.exit(f"unsupported function {name}")


def main():
    formulas = openpyxl.load_workbook(SOURCE)["Tasks and points"]
    cached = openpyxl.load_workbook(SOURCE, data_only=True)["Tasks and points"]
    last = formulas.max_row

    headings = [r for r in range(8, last + 1) if formulas[f"B{r}"].value is not None
                and (isinstance(formulas[f"A{r}"].value, bool) or str(formulas[f"A{r}"].value).startswith("="))]
    options = {}
    number_cells = []
    for validation in formulas.data_validations.dataValidation:
        for cells in validation.sqref.ranges:
            for r in range(cells.min_row, cells.max_row + 1):
                if validation.type == "list":
                    options[r] = validation.formula1.strip('"').split(",")
                else:
                    number_cells.append(r)

    checkbox_rows = [r for r in range(8, last + 1)
                     if formulas[f"C{r}"].value is not None and r not in options and r not in number_cells]
    standalone = [r for r in headings if isinstance(formulas[f"A{r}"].value, bool)]

    def state(pick_box, pick_option, pick_number):
        inputs = {}
        for r in checkbox_rows:
            inputs[f"B{r}"] = pick_box()
        for r in standalone:
            inputs[f"A{r}"] = pick_box()
        for r, choices in options.items():
            inputs[f"B{r}"] = pick_option(choices)
        for r in number_cells:
            inputs[f"B{r}"] = pick_number()
        return inputs

    states = {
        "unchecked": state(lambda: False, lambda c: c[0], lambda: 0),
        "checked": state(lambda: True, lambda c: c[-1], lambda: 1717),
        "checked-but-number-short": state(lambda: True, lambda c: c[-1], lambda: 1716),
    }
    for index, option in enumerate(next(iter(options.values()))):
        states[f"all-xp-{option}"] = state(lambda: False, lambda c, i=index: c[i], lambda: 0)
    for seed, odds in enumerate([0.1, 0.5, 0.9, 0.97, 0.995, 0.999]):
        rng = random.Random(seed)
        states[f"random-{seed}"] = state(
            lambda: rng.random() < odds,
            lambda c: c[-1] if rng.random() < odds else rng.choice(c),
            lambda: 1717 if rng.random() < odds else rng.randrange(1717),
        )

    results, mismatches = [], []
    for name, inputs in states.items():
        sheet = Sheet(formulas, inputs)
        groups = {}
        for r in headings:
            groups[str(r)] = {"finished": bool(sheet.value(f"A{r}")), "hours": number(sheet.value(f"F{r}"))}
        task_hours = {str(r): number(sheet.value(f"F{r}")) for r in options}
        # Header totals. F2 is COUNTIF(finished); G2 sums F where column A is not blank.
        assert formulas["F2"].value == "=COUNTIF(A9:A1204,TRUE)", formulas["F2"].value
        assert formulas["G2"].value == '=SUMIF(A9:A1204,"<>",F9:F1204)', formulas["G2"].value
        header = {
            "finished": sum(g["finished"] for g in groups.values()),
            "hours": sum(g["hours"] for g in groups.values()),
        }
        results.append({
            "name": name,
            "inputs": {ref[1:]: value for ref, value in inputs.items()},
            "groups": groups,
            "dropdownHours": task_hours,
            "header": header,
        })
        if name == "unchecked":
            for r in headings:
                for column, key in (("A", "finished"), ("F", "hours")):
                    expected = cached[f"{column}{r}"].value
                    if groups[str(r)][key] != expected:
                        mismatches.append(f"{column}{r}: evaluated {groups[str(r)][key]!r}, cached {expected!r}")

    for ref, key in (("F2", "finished"), ("G2", "hours")):
        if results[0]["header"][key] != cached[ref].value:
            mismatches.append(f"{ref}: evaluated {results[0]['header'][key]!r}, cached {cached[ref].value!r}")

    rows = {str(r): {"text": formulas[f"C{r}"].value, "hours": formulas[f"F{r}"].value}
            for r in checkbox_rows + number_cells}
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(
        json.dumps({"states": results, "rows": rows, "cachedMismatches": mismatches}, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )
    print(f"{len(results)} states, {len(headings)} headings, cached-value mismatches: {len(mismatches)}")
    for line in mismatches:
        print("  " + line)


if __name__ == "__main__":
    main()
