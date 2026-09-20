"""Admission and bounded execution of pure transformation authority; no host effects."""
from __future__ import annotations

import copy
import hashlib
import json
import math
import re

from .semantic_transformation_evaluator import evaluate, _refuse

SUPPORTED = frozenset(("literal path object array let if equals structural-equals greater-than includes lookup "
    "format join try-parse-json call refuse matches type length unique object-entries object-from-entries "
    "json-canonical map filter find some every").split())
CEILINGS = {"steps": 200000, "depth": 64, "nodes": 20000, "stringLength": 262144}


def _exact(value, required, optional=()):
    return isinstance(value, dict) and all(key in value for key in required) and set(value) <= set(required) | set(optional)


def load_transformation_program(authority_bytes, profile_bytes, bundle):
    for data, field in ((authority_bytes, "authorityDigest"), (profile_bytes, "profileDigest")):
        if "sha256:" + hashlib.sha256(data).hexdigest() != bundle.get(field):
            _refuse("SEJ_AUTHORITY_DIGEST_MISMATCH")
    return TransformationProgram(json.loads(authority_bytes), json.loads(profile_bytes))


class TransformationProgram:
    def __init__(self, authority, profile):
        authority, profile = copy.deepcopy(authority), copy.deepcopy(profile)
        self.profile = profile
        if (not _exact(profile, ("profileType", "profileId", "limits", "operations"))
                or profile["profileType"] != "semantic-transformation-profile.v1"
                or not isinstance(profile["profileId"], str) or not profile["profileId"]
                or not _exact(profile["limits"], CEILINGS) or not isinstance(profile["operations"], dict)):
            _refuse("SEJ_PROFILE_REJECTED")
        for key, ceiling in CEILINGS.items():
            if type(profile["limits"][key]) is not int or not 1 <= profile["limits"][key] <= ceiling:
                _refuse("SEJ_PROFILE_REJECTED")
        for name, spec in profile["operations"].items():
            if (name not in SUPPORTED or not _exact(spec, ("required",), ("optional", "expressions", "maps", "lists", "strings", "booleans"))
                    or not all(isinstance(items, list) and all(isinstance(item, str) for item in items) for items in spec.values())):
                _refuse("SEJ_PROFILE_REJECTED")
        self.inspect(authority)
        if (not _exact(authority, ("authorityType", "transformations"))
                or authority["authorityType"] != "semantic-transformation-authority.v1"
                or not isinstance(authority["transformations"], list) or not authority["transformations"]):
            _refuse("SEJ_AUTHORITY_REJECTED")
        self.expressions = {}
        graph = {}
        for entry in authority["transformations"]:
            if not _exact(entry, ("id", "expression")) or not isinstance(entry["id"], str) or not entry["id"] or entry["id"] in graph:
                _refuse("SEJ_AUTHORITY_REJECTED")
            self.expressions[entry["id"]] = entry["expression"]
            graph[entry["id"]] = []
        nodes = 0

        def admit(expression, references, depth=0):
            nonlocal nodes
            nodes += 1
            if nodes > profile["limits"]["nodes"] or depth > profile["limits"]["depth"]:
                _refuse("SEJ_LIMIT_EXCEEDED")
            spec = profile["operations"].get(expression.get("op")) if isinstance(expression, dict) and isinstance(expression.get("op"), str) else None
            if spec is None or not _exact(expression, ["op", *spec["required"]], spec.get("optional", [])):
                _refuse("SEJ_EXPRESSION_REJECTED")
            for key in spec.get("strings", []):
                if key in expression and not isinstance(expression[key], str):
                    _refuse("SEJ_EXPRESSION_REJECTED")
            for key in spec.get("booleans", []):
                if key in expression and type(expression[key]) is not bool:
                    _refuse("SEJ_EXPRESSION_REJECTED")
            for key in spec.get("expressions", []):
                admit(expression[key], references, depth + 1)
            for key in spec.get("maps", []):
                if not isinstance(expression[key], dict):
                    _refuse("SEJ_EXPRESSION_REJECTED")
                for child in expression[key].values():
                    admit(child, references, depth + 1)
            for key in spec.get("lists", []):
                if not isinstance(expression[key], list):
                    _refuse("SEJ_EXPRESSION_REJECTED")
                for child in expression[key]:
                    admit(child, references, depth + 1)
            if expression["op"] == "call":
                references.append(expression["target"])
            if expression["op"] == "matches" and (len(expression["pattern"]) > 128 or not re.fullmatch(
                    r"\^\[(?:[A-Za-z0-9]|A-Z|a-z|0-9)+\]\[(?:[A-Za-z0-9]|A-Z|a-z|0-9)+\]\*\$", expression["pattern"])):
                _refuse("SEJ_EXPRESSION_REJECTED")
            if expression["op"] == "literal":
                self.inspect(expression["value"])

        for identity, expression in self.expressions.items():
            admit(expression, graph[identity])
        visited, active, heights = set(), set(), {}

        def visit(identity, depth=0):
            if depth > profile["limits"]["depth"]:
                _refuse("SEJ_LIMIT_EXCEEDED")
            if identity not in graph:
                _refuse("SEJ_REFERENCE_REJECTED")
            if identity in active:
                _refuse("SEJ_REFERENCE_CYCLE")
            if identity in visited:
                return
            active.add(identity)
            for dependency in graph[identity]:
                visit(dependency, depth + 1)
            active.remove(identity)
            heights[identity] = max((heights[dependency] + 1 for dependency in graph[identity]), default=0)
            if heights[identity] > profile["limits"]["depth"]:
                _refuse("SEJ_LIMIT_EXCEEDED")
            visited.add(identity)

        for identity in graph:
            visit(identity)

    def inspect(self, value):
        nodes, text_units = 0, 0

        def visit(value, depth):
            nonlocal nodes, text_units
            nodes += 1
            if nodes > self.profile["limits"]["nodes"] or depth > self.profile["limits"]["depth"]:
                _refuse("SEJ_LIMIT_EXCEEDED")
            if isinstance(value, str):
                text_units += len(value.encode("utf-16-le", errors="surrogatepass")) // 2
            if text_units > self.profile["limits"]["stringLength"]:
                _refuse("SEJ_LIMIT_EXCEEDED")
            if isinstance(value, str) and any(0xD800 <= ord(ch) <= 0xDFFF for ch in value):
                _refuse("SEJ_VALUE_REJECTED")
            if (type(value) is int and abs(value) > 9007199254740991) or (type(value) is float and (not math.isfinite(value) or (value.is_integer() and abs(value) > 9007199254740991))):
                _refuse("SEJ_VALUE_REJECTED")
            if isinstance(value, list):
                for item in value:
                    visit(item, depth + 1)
            elif isinstance(value, dict):
                for key, item in value.items():
                    if not isinstance(key, str):
                        _refuse("SEJ_VALUE_REJECTED")
                    visit(key, depth + 1)
                    visit(item, depth + 1)
            elif value is not None and type(value) not in (str, bool, int, float):
                _refuse("SEJ_VALUE_REJECTED")
        visit(value, 0)
        return nodes

    def execute(self, identity, value):
        self.inspect(value)
        return _Execution(self).call(identity, copy.deepcopy(value))


class _Execution:
    def __init__(self, program):
        self.program, self.steps, self.depth = program, 0, 0

    def enter(self):
        self.steps += 1
        self.depth += 1
        if self.steps > self.program.profile["limits"]["steps"] or self.depth > self.program.profile["limits"]["depth"]:
            _refuse("SEJ_LIMIT_EXCEEDED")

    def text(self, length):
        if length > self.program.profile["limits"]["stringLength"]:
            _refuse("SEJ_LIMIT_EXCEEDED")

    def inspect(self, value):
        self.steps += self.program.inspect(value)
        if self.steps > self.program.profile["limits"]["steps"]:
            _refuse("SEJ_LIMIT_EXCEEDED")

    def call(self, identity, value):
        if identity not in self.program.expressions:
            _refuse("SEJ_REFERENCE_REJECTED")
        return evaluate(self.program.expressions[identity], {"input": value, "root": value}, self)
