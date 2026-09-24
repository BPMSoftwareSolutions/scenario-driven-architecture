"""The canonical semantic record: one strict reader and one JCS writer.

``conformance/corpus/kernel/canonical-encoding.v1.json`` is the
specification. This module resolves the reading and normalizing rules
natively, standard library only:

- RD1/RD2: input bytes are well-formed UTF-8 and exactly one RFC 8259
  value. The reader decodes strictly (never U+FFFD, never a BOM strip) and
  parses with ``object_pairs_hook`` and ``parse_constant`` hooks;
- RD3/RD4/RD5: lone surrogate escapes, duplicate member names (after
  unescaping) and container depth above 64 are refused;
- NUM1..NUM7: every number token becomes its nearest binary64 value first,
  then the value chooses the class. Exact integers within +/-(2^53-1) are
  integer-class; the integral band ``(2^53-1, 10^21)`` is refused; integral
  values at or above ``10^21`` and every other finite value are
  double-class; ``-0`` is ``0``; NaN/Infinity are refused;
- STR1/STR2/KEY1/KEY2: raw UTF-8 strings with no normalization, RFC 8785
  escaping and UTF-16 code-unit member order;
- TYP1/TYP2/TS1..TS4/ENUM1/ENUM2: declared directions only, timestamp
  normalization-or-refusal and dictionary preservation/forwarding.

DP1-e: this is a new resolver module. It changes no existing canonicalizer,
filter or recorded digest.
"""

from __future__ import annotations

import json
import math
import re
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any, Final, TypeAlias

CanonicalValue: TypeAlias = (
    bool | int | float | str | None | list["CanonicalValue"] | dict[str, "CanonicalValue"]
)

UTF8_INVALID: Final = "CANONICAL_RECORD_UTF8_INVALID"
JSON_MALFORMED: Final = "CANONICAL_RECORD_JSON_MALFORMED"
LONE_SURROGATE_REJECTED: Final = "CANONICAL_RECORD_LONE_SURROGATE_REJECTED"
DUPLICATE_KEY_REJECTED: Final = "CANONICAL_RECORD_DUPLICATE_KEY_REJECTED"
DEPTH_LIMIT_EXCEEDED: Final = "CANONICAL_RECORD_DEPTH_LIMIT_EXCEEDED"
NUMBER_NOT_FINITE: Final = "CANONICAL_RECORD_NUMBER_NOT_FINITE"
INTEGER_OUT_OF_RANGE: Final = "CANONICAL_RECORD_INTEGER_OUT_OF_RANGE"
TIMESTAMP_REJECTED: Final = "CANONICAL_RECORD_TIMESTAMP_REJECTED"
ENUM_VALUE_REJECTED: Final = "CANONICAL_RECORD_ENUM_VALUE_REJECTED"
FIELD_TYPE_REJECTED: Final = "CANONICAL_RECORD_FIELD_TYPE_REJECTED"

MAX_SAFE_INTEGER: Final = 9007199254740991
INTEGRAL_DOUBLE_BAND_TOP: Final = 10**21
MAX_DEPTH: Final = 64
EPOCH_MILLIS_MIN: Final = -62135596800000
EPOCH_MILLIS_MAX: Final = 253402300799999

_TIMESTAMP_PATTERN: Final = re.compile(
    r"(?P<year>[0-9]{4})-(?P<month>[0-9]{2})-(?P<day>[0-9]{2})"
    r"T(?P<hour>[0-9]{2}):(?P<minute>[0-9]{2}):(?P<second>[0-9]{2})"
    r"(?:\.(?P<fraction>[0-9]{1,9}))?"
    r"(?:Z|\+00:00)"
)

_EPOCH = datetime(1970, 1, 1)
_EPOCH_ORDINAL: Final = date(1970, 1, 1).toordinal()

_STRING_ESCAPES: Final = {
    '"': '\\"',
    "\\": "\\\\",
    "\b": "\\b",
    "\t": "\\t",
    "\n": "\\n",
    "\f": "\\f",
    "\r": "\\r",
}


class CanonicalRecordError(ValueError):
    """A declared refusal while reading or normalizing a canonical record."""

    def __init__(self, code: str, detail: str = "") -> None:
        super().__init__(code if not detail else f"{code}:{detail}")
        self.code = code
        self.detail = detail


@dataclass(frozen=True)
class EnumEntry:
    """One declared dictionary entry (ENUM1)."""

    entry_id: int
    value: str
    status: str
    canonical_value: str | None


@dataclass(frozen=True)
class Dictionary:
    """A declared enum dictionary with id and value lookups (ENUM1/ENUM5)."""

    by_id: Mapping[int, EnumEntry]
    by_value: Mapping[str, EnumEntry]

    @classmethod
    def from_declaration(cls, declaration: Mapping[str, Any]) -> Dictionary:
        by_id: dict[int, EnumEntry] = {}
        by_value: dict[str, EnumEntry] = {}
        for raw in declaration["entries"]:
            entry = EnumEntry(
                entry_id=int(raw["id"]),
                value=str(raw["value"]),
                status=str(raw["status"]),
                canonical_value=(
                    None if raw.get("canonicalValue") is None else str(raw["canonicalValue"])
                ),
            )
            by_id[entry.entry_id] = entry
            by_value[entry.value] = entry
        return cls(by_id=by_id, by_value=by_value)

    def normalize(self, value: str) -> str:
        """ENUM2: a current value is kept, a deprecated value forwards."""
        entry = self.by_value.get(value)
        if entry is None or entry.status != "deprecated":
            return value
        if entry.canonical_value is None:
            raise ValueError("dictionary entry is deprecated without canonicalValue")
        return entry.canonical_value


@dataclass(frozen=True)
class FieldSpec:
    """One declared field type (TYP1). ``kind`` is any, timestamp or enum."""

    kind: str
    dictionary: str | None = None
    record_type: str | None = None
    items: FieldSpec | None = None


@dataclass(frozen=True)
class RecordSpec:
    """One declared record type: its fields by name (TYP1)."""

    fields: Mapping[str, FieldSpec]


@dataclass(frozen=True)
class Declarations:
    """The corpus's test-local record types and dictionaries (TYP3)."""

    records: Mapping[str, RecordSpec]
    dictionaries: Mapping[str, Dictionary]

    @classmethod
    def from_corpus(
        cls,
        record_types: Mapping[str, Any],
        dictionaries: Mapping[str, Any],
    ) -> Declarations:
        parsed_dictionaries = {
            str(name): Dictionary.from_declaration(declaration)
            for name, declaration in dictionaries.items()
        }
        parsed_records = {
            str(name): RecordSpec(
                fields={
                    str(field_name): _field_spec(field_declaration)
                    for field_name, field_declaration in declaration["fields"].items()
                }
            )
            for name, declaration in record_types.items()
        }
        return cls(records=parsed_records, dictionaries=parsed_dictionaries)


def _field_spec(declaration: Mapping[str, Any]) -> FieldSpec:
    kind = str(declaration["type"])
    if kind == "array":
        return FieldSpec(kind="array", items=_field_spec(declaration["items"]))
    if kind == "enum":
        return FieldSpec(kind="enum", dictionary=str(declaration["dictionary"]))
    if kind == "record":
        return FieldSpec(kind="record", record_type=str(declaration["recordType"]))
    return FieldSpec(kind=kind)


def root_field_spec(record_type: str, declarations: Declarations | None) -> FieldSpec | None:
    """The root position: ``any`` has no declaration, a record type is one."""
    if record_type == "any":
        return None
    if declarations is None:
        raise ValueError(f"record type {record_type!r} needs declarations")
    if record_type not in declarations.records:
        raise ValueError(f"undeclared record type {record_type!r}")
    return FieldSpec(kind="record", record_type=record_type)


def dictionary_for(spec: FieldSpec, declarations: Declarations | None) -> Dictionary:
    if spec.dictionary is None or declarations is None:
        raise ValueError("enum position without a declared dictionary")
    try:
        return declarations.dictionaries[spec.dictionary]
    except KeyError as exc:
        raise ValueError(f"undeclared dictionary {spec.dictionary!r}") from exc


def record_for(spec: FieldSpec, declarations: Declarations | None) -> RecordSpec:
    if spec.record_type is None or declarations is None:
        raise ValueError("record position without a declared record type")
    try:
        return declarations.records[spec.record_type]
    except KeyError as exc:
        raise ValueError(f"undeclared record type {spec.record_type!r}") from exc


def _has_lone_surrogate(value: str) -> bool:
    return any(0xD800 <= ord(character) <= 0xDFFF for character in value)


def _reject_duplicate_members(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    seen: set[str] = set()
    for name, _ in pairs:
        if name in seen:
            raise CanonicalRecordError(DUPLICATE_KEY_REJECTED, name)
        seen.add(name)
    return dict(pairs)


def _reject_constant(token: str) -> Any:
    raise CanonicalRecordError(JSON_MALFORMED, token)


def _classify_double(value: float) -> int | float:
    if not math.isfinite(value):
        raise CanonicalRecordError(NUMBER_NOT_FINITE, repr(value))
    if value == 0.0:
        return 0
    if value.is_integer():
        if abs(value) <= MAX_SAFE_INTEGER:
            return int(value)
        if abs(value) < INTEGRAL_DOUBLE_BAND_TOP:
            raise CanonicalRecordError(INTEGER_OUT_OF_RANGE, repr(value))
    return value


def _number_from_integer_token(token: str) -> int | float:
    try:
        exact = int(token)
    except ValueError as exc:
        raise CanonicalRecordError(NUMBER_NOT_FINITE, token) from exc
    if abs(exact) <= MAX_SAFE_INTEGER:
        return exact
    try:
        value = float(exact)
    except OverflowError:
        raise CanonicalRecordError(NUMBER_NOT_FINITE, token) from None
    return _classify_double(value)


def _number_from_float_token(token: str) -> int | float:
    return _classify_double(float(token))


def _scan(value: Any, depth: int) -> CanonicalValue:
    if isinstance(value, str):
        if _has_lone_surrogate(value):
            raise CanonicalRecordError(LONE_SURROGATE_REJECTED)
        return value
    if value is None or isinstance(value, (bool, int, float)):
        return value
    if isinstance(value, list):
        if depth + 1 > MAX_DEPTH:
            raise CanonicalRecordError(DEPTH_LIMIT_EXCEEDED)
        return [_scan(item, depth + 1) for item in value]
    if isinstance(value, dict):
        if depth + 1 > MAX_DEPTH:
            raise CanonicalRecordError(DEPTH_LIMIT_EXCEEDED)
        scanned: dict[str, CanonicalValue] = {}
        for name, item in value.items():
            if _has_lone_surrogate(name):
                raise CanonicalRecordError(LONE_SURROGATE_REJECTED, name)
            scanned[name] = _scan(item, depth + 1)
        return scanned
    raise CanonicalRecordError(JSON_MALFORMED, repr(value))


def _decode_input(data: str | bytes | bytearray | memoryview) -> str:
    if isinstance(data, str):
        try:
            raw = data.encode("utf-8")
        except UnicodeEncodeError as exc:
            raise CanonicalRecordError(UTF8_INVALID, "input string is not UTF-8 encodable") from exc
    elif isinstance(data, (bytes, bytearray, memoryview)):
        raw = bytes(data)
    else:
        raise TypeError(f"canonical record input must be str or bytes, not {type(data).__name__}")
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise CanonicalRecordError(UTF8_INVALID, str(exc)) from exc


def _parse(text: str) -> CanonicalValue:
    try:
        raw = json.loads(
            text,
            parse_int=_number_from_integer_token,
            parse_float=_number_from_float_token,
            parse_constant=_reject_constant,
            object_pairs_hook=_reject_duplicate_members,
        )
    except CanonicalRecordError:
        raise
    except json.JSONDecodeError as exc:
        raise CanonicalRecordError(JSON_MALFORMED, str(exc)) from exc
    except RecursionError as exc:
        raise CanonicalRecordError(DEPTH_LIMIT_EXCEEDED) from exc
    return _scan(raw, 0)


def _normalize(value: CanonicalValue, spec: FieldSpec | None, declarations: Declarations | None) -> CanonicalValue:
    if spec is None or spec.kind == "any":
        return value
    if value is None:
        return None
    if spec.kind == "timestamp":
        if not isinstance(value, str):
            raise CanonicalRecordError(TIMESTAMP_REJECTED)
        return normalize_timestamp(value)
    if spec.kind == "enum":
        if not isinstance(value, str):
            raise CanonicalRecordError(ENUM_VALUE_REJECTED)
        return dictionary_for(spec, declarations).normalize(value)
    if spec.kind == "array":
        if not isinstance(value, list):
            raise CanonicalRecordError(FIELD_TYPE_REJECTED)
        return [_normalize(item, spec.items, declarations) for item in value]
    if spec.kind == "record":
        if not isinstance(value, dict):
            raise CanonicalRecordError(FIELD_TYPE_REJECTED)
        record = record_for(spec, declarations)
        return {
            name: _normalize(item, record.fields.get(name), declarations)
            for name, item in value.items()
        }
    raise ValueError(f"undeclared field kind {spec.kind!r}")


def _timestamp_components(value: str) -> tuple[int, int, int, int, int, int, str]:
    match = _TIMESTAMP_PATTERN.fullmatch(value)
    if match is None:
        raise CanonicalRecordError(TIMESTAMP_REJECTED)
    year = int(match.group("year"))
    month = int(match.group("month"))
    day = int(match.group("day"))
    hour = int(match.group("hour"))
    minute = int(match.group("minute"))
    second = int(match.group("second"))
    try:
        date(year, month, day)
    except ValueError as exc:
        raise CanonicalRecordError(TIMESTAMP_REJECTED) from exc
    if hour > 23 or minute > 59 or second > 59:
        raise CanonicalRecordError(TIMESTAMP_REJECTED)
    fraction = match.group("fraction") or ""
    millis = (fraction + "000")[:3]
    return year, month, day, hour, minute, second, millis


def normalize_timestamp(value: str) -> str:
    """TS2/TS3: admit the declared forms, truncate to milliseconds, write Z."""
    year, month, day, hour, minute, second, millis = _timestamp_components(value)
    return (
        f"{year:04d}-{month:02d}-{day:02d}T{hour:02d}:{minute:02d}:{second:02d}.{millis}Z"
    )


def timestamp_to_millis(value: str) -> int:
    """TS5: epoch milliseconds of a canonical timestamp."""
    year, month, day, hour, minute, second, millis = _timestamp_components(value)
    days = date(year, month, day).toordinal() - _EPOCH_ORDINAL
    return days * 86400000 + hour * 3600000 + minute * 60000 + second * 1000 + int(millis)


def timestamp_from_millis(millis: int) -> str:
    """TS1/TS5: the canonical timestamp of an epoch-millisecond value."""
    moment = _EPOCH + timedelta(milliseconds=millis)
    return (
        f"{moment.year:04d}-{moment.month:02d}-{moment.day:02d}T"
        f"{moment.hour:02d}:{moment.minute:02d}:{moment.second:02d}."
        f"{moment.microsecond // 1000:03d}Z"
    )


def format_double(value: float) -> str:
    """NUM7: the ECMAScript Number::toString layout of a finite double."""
    negative = math.copysign(1.0, value) < 0
    text = repr(abs(value))
    if "e" in text:
        mantissa, exponent_text = text.split("e")
        exponent = int(exponent_text)
    else:
        mantissa, exponent = text, 0
    if "." in mantissa:
        integer_part, fraction_part = mantissa.split(".")
    else:
        integer_part, fraction_part = mantissa, ""
    if integer_part != "0":
        digits = (integer_part + fraction_part).rstrip("0")
        point = len(integer_part) + exponent
    else:
        stripped = fraction_part.lstrip("0")
        digits = stripped.rstrip("0")
        point = -(len(fraction_part) - len(stripped))
    count = len(digits)
    if count <= point <= 21:
        body = digits + "0" * (point - count)
    elif 0 < point <= 21:
        body = digits[:point] + "." + digits[point:]
    elif -6 < point <= 0:
        body = "0." + "0" * (-point) + digits
    else:
        magnitude = abs(point - 1)
        sign = "+" if point - 1 >= 0 else "-"
        if count == 1:
            body = digits + "e" + sign + str(magnitude)
        else:
            body = digits[0] + "." + digits[1:] + "e" + sign + str(magnitude)
    return ("-" if negative else "") + body


def quote_string(value: str) -> str:
    """STR2: escape exactly the RFC 8785 set, write everything else raw."""
    pieces = ['"']
    for character in value:
        escaped = _STRING_ESCAPES.get(character)
        if escaped is not None:
            pieces.append(escaped)
        elif character < " ":
            pieces.append(f"\\u{ord(character):04x}")
        else:
            pieces.append(character)
    pieces.append('"')
    return "".join(pieces)


def _write_value(pieces: list[str], value: CanonicalValue) -> None:
    if value is None:
        pieces.append("null")
    elif value is True:
        pieces.append("true")
    elif value is False:
        pieces.append("false")
    elif isinstance(value, int):
        pieces.append(str(value))
    elif isinstance(value, float):
        pieces.append(format_double(value))
    elif isinstance(value, str):
        pieces.append(quote_string(value))
    elif isinstance(value, list):
        pieces.append("[")
        for index, item in enumerate(value):
            if index:
                pieces.append(",")
            _write_value(pieces, item)
        pieces.append("]")
    else:
        pieces.append("{")
        for index, name in enumerate(sorted(value, key=lambda key: key.encode("utf-16-be"))):
            if index:
                pieces.append(",")
            pieces.append(quote_string(name))
            pieces.append(":")
            _write_value(pieces, value[name])
        pieces.append("}")


def write(value: CanonicalValue) -> bytes:
    """REC1/KEY2: the canonical UTF-8 text of one typed value."""
    pieces: list[str] = []
    _write_value(pieces, value)
    return "".join(pieces).encode("utf-8")


def read(
    data: str | bytes | bytearray | memoryview,
    record_type: str = "any",
    declarations: Declarations | None = None,
) -> CanonicalValue:
    """RD/NUM/TYP: read one record and normalize it under its declarations."""
    spec = root_field_spec(record_type, declarations)
    return _normalize(_parse(_decode_input(data)), spec, declarations)


def normalize(
    data: str | bytes | bytearray | memoryview,
    record_type: str = "any",
    declarations: Declarations | None = None,
) -> bytes:
    """REC1: canonical text bytes of one record read from ``data``."""
    return write(read(data, record_type, declarations))
