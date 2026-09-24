"""CE1: the minimal value codec that proves the canonical byte contract.

``conformance/corpus/kernel/canonical-encoding.v1.json`` is the
specification. CE1 is explicitly not the wire (CE1-0): one byte string is one
canonical record, with no preamble, no dictionary digest, no graph reference
and no frames. This module resolves the tag table, the minimal 8-byte LEB128
varint with zigzag signed values, the UTF-16 code-unit map key order and the
type-aware decode of CE1-1..CE1-12 and L1..L6 natively, standard library
only.

DP1-e: this is a new resolver module. It changes no existing canonicalizer,
filter or recorded digest.
"""

from __future__ import annotations

import math
import struct
from typing import Final, cast

from .canonical_record import (
    EPOCH_MILLIS_MAX,
    EPOCH_MILLIS_MIN,
    INTEGRAL_DOUBLE_BAND_TOP,
    MAX_DEPTH,
    MAX_SAFE_INTEGER,
    CanonicalValue,
    Declarations,
    Dictionary,
    FieldSpec,
    RecordSpec,
    dictionary_for,
    record_for,
    root_field_spec,
    timestamp_from_millis,
    timestamp_to_millis,
)

TRUNCATED: Final = "CE1_TRUNCATED"
TRAILING_BYTES_REJECTED: Final = "CE1_TRAILING_BYTES_REJECTED"
TAG_UNSUPPORTED: Final = "CE1_TAG_UNSUPPORTED"
TAG_TYPE_REJECTED: Final = "CE1_TAG_TYPE_REJECTED"
VARINT_NON_CANONICAL: Final = "CE1_VARINT_NON_CANONICAL"
VARINT_LIMIT_EXCEEDED: Final = "CE1_VARINT_LIMIT_EXCEEDED"
VARINT_OUT_OF_RANGE: Final = "CE1_VARINT_OUT_OF_RANGE"
INTEGER_OUT_OF_RANGE: Final = "CE1_INTEGER_OUT_OF_RANGE"
DOUBLE_NOT_FINITE: Final = "CE1_DOUBLE_NOT_FINITE"
DOUBLE_NON_CANONICAL: Final = "CE1_DOUBLE_NON_CANONICAL"
UTF8_INVALID: Final = "CE1_UTF8_INVALID"
MAP_KEY_ORDER_REJECTED: Final = "CE1_MAP_KEY_ORDER_REJECTED"
ENUM_ID_UNRESOLVED: Final = "CE1_ENUM_ID_UNRESOLVED"
ENUM_NON_CANONICAL: Final = "CE1_ENUM_NON_CANONICAL"
TIMESTAMP_OUT_OF_RANGE: Final = "CE1_TIMESTAMP_OUT_OF_RANGE"
DEPTH_LIMIT_EXCEEDED: Final = "CE1_DEPTH_LIMIT_EXCEEDED"

_NULL: Final = 0x00
_FALSE: Final = 0x01
_TRUE: Final = 0x02
_INT: Final = 0x03
_DOUBLE: Final = 0x04
_STRING: Final = 0x05
_ARRAY: Final = 0x06
_MAP: Final = 0x07
_ENUM: Final = 0x50
_UNKNOWN_ENUM: Final = 0x51
_TIMESTAMP: Final = 0x60

_ANY_TAGS: Final = frozenset({_NULL, _FALSE, _TRUE, _INT, _DOUBLE, _STRING, _ARRAY, _MAP})
_TIMESTAMP_TAGS: Final = frozenset({_NULL, _TIMESTAMP})
_ENUM_TAGS: Final = frozenset({_NULL, _ENUM, _UNKNOWN_ENUM})
_ARRAY_TAGS: Final = frozenset({_NULL, _ARRAY})
_RECORD_TAGS: Final = frozenset({_NULL, _MAP})
_KNOWN_TAGS: Final = frozenset(
    {_NULL, _FALSE, _TRUE, _INT, _DOUBLE, _STRING, _ARRAY, _MAP, _ENUM, _UNKNOWN_ENUM, _TIMESTAMP}
)


class Ce1Error(ValueError):
    """A declared refusal while decoding a CE1 byte string."""

    def __init__(self, code: str, detail: str = "") -> None:
        super().__init__(code if not detail else f"{code}:{detail}")
        self.code = code
        self.detail = detail


def _admitted_tags(spec: FieldSpec | None) -> frozenset[int]:
    if spec is None:
        return _ANY_TAGS
    if spec.kind == "timestamp":
        return _TIMESTAMP_TAGS
    if spec.kind == "enum":
        return _ENUM_TAGS
    if spec.kind == "array":
        return _ARRAY_TAGS
    if spec.kind == "record":
        return _RECORD_TAGS
    return _ANY_TAGS


def _zigzag(value: int) -> int:
    return value * 2 if value >= 0 else -value * 2 - 1


def _unzigzag(value: int) -> int:
    return (value >> 1) ^ -(value & 1)


def _uvarint(out: bytearray, value: int) -> None:
    while True:
        group = value & 0x7F
        value >>= 7
        if value:
            out.append(group | 0x80)
        else:
            out.append(group)
            return


def _encode_string(out: bytearray, value: str) -> None:
    encoded = value.encode("utf-8")
    out.append(_STRING)
    _uvarint(out, len(encoded))
    out.extend(encoded)


def _encode_array(
    out: bytearray,
    value: list[CanonicalValue],
    items: FieldSpec | None,
    declarations: Declarations | None,
) -> None:
    out.append(_ARRAY)
    _uvarint(out, len(value))
    for item in value:
        _encode_value(out, item, items, declarations)


def _encode_map(
    out: bytearray,
    value: dict[str, CanonicalValue],
    record: RecordSpec | None,
    declarations: Declarations | None,
) -> None:
    out.append(_MAP)
    _uvarint(out, len(value))
    for name in sorted(value, key=lambda key: key.encode("utf-16-be")):
        encoded = name.encode("utf-8")
        _uvarint(out, len(encoded))
        out.extend(encoded)
        spec = None if record is None else record.fields.get(name)
        _encode_value(out, value[name], spec, declarations)


def _encode_enum(
    out: bytearray,
    value: str,
    spec: FieldSpec,
    declarations: Declarations | None,
) -> None:
    dictionary = dictionary_for(spec, declarations)
    entry = dictionary.by_value.get(value)
    if entry is not None and entry.status == "current":
        out.append(_ENUM)
        _uvarint(out, entry.entry_id)
        return
    if entry is not None:
        if entry.canonical_value is None:
            raise ValueError("dictionary entry is deprecated without canonicalValue")
        canonical = dictionary.by_value[entry.canonical_value]
        out.append(_ENUM)
        _uvarint(out, canonical.entry_id)
        return
    encoded = value.encode("utf-8")
    out.append(_UNKNOWN_ENUM)
    _uvarint(out, len(encoded))
    out.extend(encoded)


def _encode_value(
    out: bytearray,
    value: CanonicalValue,
    spec: FieldSpec | None,
    declarations: Declarations | None,
) -> None:
    if spec is None or spec.kind == "any":
        if value is None:
            out.append(_NULL)
        elif value is True:
            out.append(_TRUE)
        elif value is False:
            out.append(_FALSE)
        elif isinstance(value, int):
            out.append(_INT)
            _uvarint(out, _zigzag(value))
        elif isinstance(value, float):
            out.append(_DOUBLE)
            out.extend(struct.pack(">d", value))
        elif isinstance(value, str):
            _encode_string(out, value)
        elif isinstance(value, list):
            _encode_array(out, value, None, declarations)
        elif isinstance(value, dict):
            _encode_map(out, value, None, declarations)
        else:
            raise TypeError(f"not a canonical value: {type(value).__name__}")
        return
    if value is None:
        out.append(_NULL)
        return
    if spec.kind == "timestamp":
        if not isinstance(value, str):
            raise TypeError(f"not a canonical timestamp: {type(value).__name__}")
        out.append(_TIMESTAMP)
        _uvarint(out, _zigzag(timestamp_to_millis(value)))
        return
    if spec.kind == "enum":
        if not isinstance(value, str):
            raise TypeError(f"not a canonical enum value: {type(value).__name__}")
        _encode_enum(out, value, spec, declarations)
        return
    if spec.kind == "array":
        if not isinstance(value, list):
            raise TypeError(f"not a canonical array: {type(value).__name__}")
        _encode_array(out, value, spec.items, declarations)
        return
    if spec.kind == "record":
        if not isinstance(value, dict):
            raise TypeError(f"not a canonical record: {type(value).__name__}")
        _encode_map(out, value, record_for(spec, declarations), declarations)
        return
    raise ValueError(f"undeclared field kind {spec.kind!r}")


def encode(
    value: CanonicalValue,
    record_type: str = "any",
    declarations: Declarations | None = None,
) -> bytes:
    """L1/L3: the CE1 byte string of one canonical record."""
    out = bytearray()
    _encode_value(out, value, root_field_spec(record_type, declarations), declarations)
    return bytes(out)


class _Reader:
    """A bounds-checked cursor over one CE1 byte string."""

    def __init__(self, data: bytes) -> None:
        self._data = data
        self._position = 0

    @property
    def remaining(self) -> int:
        return len(self._data) - self._position

    def read_byte(self) -> int:
        if self._position >= len(self._data):
            raise Ce1Error(TRUNCATED)
        byte = self._data[self._position]
        self._position += 1
        return byte

    def take(self, count: int) -> bytes:
        if count > self.remaining:
            raise Ce1Error(TRUNCATED)
        start = self._position
        self._position += count
        return self._data[start : start + count]

    def read_varint(self) -> int:
        value = 0
        for index in range(8):
            byte = self.read_byte()
            value |= (byte & 0x7F) << (7 * index)
            if byte & 0x80 == 0:
                if index > 0 and byte == 0x00:
                    raise Ce1Error(VARINT_NON_CANONICAL)
                return value
            if index == 7:
                raise Ce1Error(VARINT_LIMIT_EXCEEDED)
        raise Ce1Error(VARINT_LIMIT_EXCEEDED)


def _check_length(reader: _Reader, length: int) -> None:
    if length > MAX_SAFE_INTEGER:
        raise Ce1Error(VARINT_OUT_OF_RANGE)
    if length > reader.remaining:
        raise Ce1Error(TRUNCATED)


def _read_string(reader: _Reader) -> str:
    length = reader.read_varint()
    _check_length(reader, length)
    raw = reader.take(length)
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise Ce1Error(UTF8_INVALID, str(exc)) from exc


def _read_int(reader: _Reader) -> int:
    value = _unzigzag(reader.read_varint())
    if abs(value) > MAX_SAFE_INTEGER:
        raise Ce1Error(INTEGER_OUT_OF_RANGE)
    return value


def _read_double(reader: _Reader) -> float:
    raw = reader.take(8)
    value = cast(float, struct.unpack(">d", raw)[0])
    if not math.isfinite(value):
        raise Ce1Error(DOUBLE_NOT_FINITE)
    if value == 0.0:
        raise Ce1Error(DOUBLE_NON_CANONICAL)
    if value.is_integer():
        if abs(value) <= MAX_SAFE_INTEGER:
            raise Ce1Error(DOUBLE_NON_CANONICAL)
        if abs(value) < INTEGRAL_DOUBLE_BAND_TOP:
            raise Ce1Error(INTEGER_OUT_OF_RANGE)
    return value


def _read_timestamp(reader: _Reader) -> str:
    millis = _unzigzag(reader.read_varint())
    if millis < EPOCH_MILLIS_MIN or millis > EPOCH_MILLIS_MAX:
        raise Ce1Error(TIMESTAMP_OUT_OF_RANGE)
    return timestamp_from_millis(millis)


def _read_enum(reader: _Reader, dictionary: Dictionary) -> str:
    entry_id = reader.read_varint()
    if entry_id > MAX_SAFE_INTEGER:
        raise Ce1Error(VARINT_OUT_OF_RANGE)
    entry = dictionary.by_id.get(entry_id)
    if entry is None:
        raise Ce1Error(ENUM_ID_UNRESOLVED, str(entry_id))
    if entry.status == "deprecated":
        if entry.canonical_value is None:
            raise ValueError("dictionary entry is deprecated without canonicalValue")
        return entry.canonical_value
    return entry.value


def _read_unknown_enum(reader: _Reader, dictionary: Dictionary) -> str:
    value = _read_string(reader)
    if value in dictionary.by_value:
        raise Ce1Error(ENUM_NON_CANONICAL, value)
    return value


def _read_array(
    reader: _Reader,
    items: FieldSpec | None,
    depth: int,
    declarations: Declarations | None,
) -> list[CanonicalValue]:
    count = reader.read_varint()
    _check_length(reader, count)
    return [_decode_value(reader, items, depth + 1, declarations) for _ in range(count)]


def _read_map(
    reader: _Reader,
    record: RecordSpec | None,
    depth: int,
    declarations: Declarations | None,
) -> dict[str, CanonicalValue]:
    count = reader.read_varint()
    _check_length(reader, count)
    result: dict[str, CanonicalValue] = {}
    previous: bytes | None = None
    for _ in range(count):
        name = _read_string(reader)
        units = name.encode("utf-16-be")
        if previous is not None and units <= previous:
            raise Ce1Error(MAP_KEY_ORDER_REJECTED, name)
        previous = units
        spec = None if record is None else record.fields.get(name)
        result[name] = _decode_value(reader, spec, depth + 1, declarations)
    return result


def _decode_value(
    reader: _Reader,
    spec: FieldSpec | None,
    depth: int,
    declarations: Declarations | None,
) -> CanonicalValue:
    tag = reader.read_byte()
    if tag not in _KNOWN_TAGS:
        raise Ce1Error(TAG_UNSUPPORTED, f"0x{tag:02x}")
    if tag not in _admitted_tags(spec):
        raise Ce1Error(TAG_TYPE_REJECTED, f"0x{tag:02x}")
    if tag == _NULL:
        return None
    if tag == _FALSE:
        return False
    if tag == _TRUE:
        return True
    if tag == _INT:
        return _read_int(reader)
    if tag == _DOUBLE:
        return _read_double(reader)
    if tag == _STRING:
        return _read_string(reader)
    if tag == _ENUM:
        if spec is None:
            raise Ce1Error(TAG_TYPE_REJECTED, f"0x{tag:02x}")
        return _read_enum(reader, dictionary_for(spec, declarations))
    if tag == _UNKNOWN_ENUM:
        if spec is None:
            raise Ce1Error(TAG_TYPE_REJECTED, f"0x{tag:02x}")
        return _read_unknown_enum(reader, dictionary_for(spec, declarations))
    if tag == _TIMESTAMP:
        return _read_timestamp(reader)
    if depth > MAX_DEPTH:
        raise Ce1Error(DEPTH_LIMIT_EXCEEDED)
    if tag == _ARRAY:
        items = spec.items if spec is not None else None
        return _read_array(reader, items, depth, declarations)
    if tag == _MAP:
        record = record_for(spec, declarations) if spec is not None else None
        return _read_map(reader, record, depth, declarations)
    raise Ce1Error(TAG_UNSUPPORTED, f"0x{tag:02x}")


def decode(
    data: bytes | bytearray | memoryview,
    record_type: str = "any",
    declarations: Declarations | None = None,
) -> CanonicalValue:
    """L2/L5/L6: decode one CE1 byte string under its declared types."""
    reader = _Reader(bytes(data))
    value = _decode_value(reader, root_field_spec(record_type, declarations), 1, declarations)
    if reader.remaining > 0:
        raise Ce1Error(TRAILING_BYTES_REJECTED)
    return value
