import {
  CanonicalEncodingRefusal,
  canonicalContext,
  compareCodeUnitOrder,
  dictionaryIndex,
  epochMsToTimestamp,
  memberPosition,
  normalizeCanonicalValue,
  rootPosition,
  textToUtf8,
  timestampToEpochMs,
  utf8ToText
} from "./canonical-record.mjs";

const MAX_DEPTH = 64;
const MAX_INTEGER = 9007199254740991n;
const MAX_UNSIGNED_DOMAIN = 9007199254740991n;
const MIN_TIMESTAMP_MS = -62135596800000n;
const MAX_TIMESTAMP_MS = 253402300799999n;
const DOUBLE_VIEW = new DataView(new ArrayBuffer(8));
const ANY_POSITION = Object.freeze({ type: "any" });

const ADMITTED_TAGS = {
  any: new Set([0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07]),
  timestamp: new Set([0x00, 0x60]),
  enum: new Set([0x00, 0x50, 0x51]),
  array: new Set([0x00, 0x06]),
  record: new Set([0x00, 0x07])
};
const SUPPORTED_TAGS = new Set([0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x50, 0x51, 0x60]);

function refuse(code, detail) {
  throw new CanonicalEncodingRefusal(code, detail);
}

function readByte(reader) {
  if (reader.index >= reader.bytes.length) refuse("CE1_TRUNCATED");
  const byte = reader.bytes[reader.index];
  reader.index += 1;
  return byte;
}

function readBytes(reader, length) {
  if (length > reader.bytes.length - reader.index) refuse("CE1_TRUNCATED");
  const bytes = reader.bytes.subarray(reader.index, reader.index + length);
  reader.index += length;
  return bytes;
}

function readUvarint(reader) {
  let value = 0n;
  for (let group = 0; group < 8; group += 1) {
    const byte = readByte(reader);
    value |= BigInt(byte & 0x7f) << BigInt(group * 7);
    if ((byte & 0x80) === 0) {
      if (group > 0 && byte === 0x00) refuse("CE1_VARINT_NON_CANONICAL");
      return value;
    }
  }
  refuse("CE1_VARINT_LIMIT_EXCEEDED");
  return 0n;
}

function readUnsignedDomain(reader) {
  const value = readUvarint(reader);
  if (value > MAX_UNSIGNED_DOMAIN) refuse("CE1_VARINT_OUT_OF_RANGE");
  return value;
}

function readStringPayload(reader) {
  const length = readUnsignedDomain(reader);
  if (length > BigInt(reader.bytes.length - reader.index)) refuse("CE1_TRUNCATED");
  return utf8ToText(readBytes(reader, Number(length)), "CE1_UTF8_INVALID");
}

function zigzagDecode(value) {
  if ((value & 1n) === 0n) return value >> 1n;
  return -((value + 1n) >> 1n);
}

function decodeInteger(reader) {
  const value = zigzagDecode(readUvarint(reader));
  if (value > MAX_INTEGER || value < -MAX_INTEGER) refuse("CE1_INTEGER_OUT_OF_RANGE");
  return value;
}

function decodeDouble(reader) {
  const bytes = readBytes(reader, 8);
  const view = new DataView(bytes.buffer, bytes.byteOffset, 8);
  const value = view.getFloat64(0, false);
  if (!Number.isFinite(value)) refuse("CE1_DOUBLE_NOT_FINITE");
  if (value === 0) refuse("CE1_DOUBLE_NON_CANONICAL");
  if (Number.isInteger(value)) {
    const magnitude = Math.abs(value);
    if (magnitude <= 9007199254740991) refuse("CE1_DOUBLE_NON_CANONICAL");
    if (magnitude < 1e21) refuse("CE1_INTEGER_OUT_OF_RANGE");
  }
  return value;
}

function decodeArray(reader, position, context, depth) {
  if (depth > MAX_DEPTH) refuse("CE1_DEPTH_LIMIT_EXCEEDED");
  const count = readUnsignedDomain(reader);
  if (count > BigInt(reader.bytes.length - reader.index)) refuse("CE1_TRUNCATED");
  const items = position.items ?? ANY_POSITION;
  const values = [];
  for (let index = 0n; index < count; index += 1n) values.push(decodeValue(reader, items, context, depth + 1));
  return values;
}

function decodeMap(reader, position, context, depth) {
  if (depth > MAX_DEPTH) refuse("CE1_DEPTH_LIMIT_EXCEEDED");
  const count = readUnsignedDomain(reader);
  if (count > BigInt(reader.bytes.length - reader.index)) refuse("CE1_TRUNCATED");
  const members = new Map();
  let previous = null;
  for (let index = 0n; index < count; index += 1n) {
    const name = readStringPayload(reader);
    if (previous !== null && compareCodeUnitOrder(previous, name) >= 0) refuse("CE1_MAP_KEY_ORDER_REJECTED", name);
    previous = name;
    members.set(name, decodeValue(reader, memberPosition(position, name, context), context, depth + 1));
  }
  return members;
}

function decodeEnumId(reader, position, context) {
  const id = readUnsignedDomain(reader);
  const index = dictionaryIndex(context, position.dictionary).byId.get(id);
  if (index === undefined) refuse("CE1_ENUM_ID_UNRESOLVED", id.toString());
  return index.status === "deprecated" ? index.canonicalValue : index.value;
}

function decodeUnknownEnum(reader, position, context) {
  const value = readStringPayload(reader);
  const index = dictionaryIndex(context, position.dictionary);
  if (index.currentByValue.has(value) || index.deprecatedByValue.has(value)) refuse("CE1_ENUM_NON_CANONICAL", value);
  return value;
}

function decodeTimestamp(reader) {
  const milliseconds = zigzagDecode(readUvarint(reader));
  if (milliseconds < MIN_TIMESTAMP_MS || milliseconds > MAX_TIMESTAMP_MS) refuse("CE1_TIMESTAMP_OUT_OF_RANGE");
  return epochMsToTimestamp(Number(milliseconds));
}

function decodeValue(reader, position, context, depth) {
  const tag = readByte(reader);
  if (!SUPPORTED_TAGS.has(tag)) refuse("CE1_TAG_UNSUPPORTED", `tag 0x${tag.toString(16)}`);
  if (!ADMITTED_TAGS[position.type].has(tag)) refuse("CE1_TAG_TYPE_REJECTED", `tag 0x${tag.toString(16)}`);
  if (tag === 0x00) return null;
  if (tag === 0x01) return false;
  if (tag === 0x02) return true;
  if (tag === 0x03) return decodeInteger(reader);
  if (tag === 0x04) return decodeDouble(reader);
  if (tag === 0x05) return readStringPayload(reader);
  if (tag === 0x06) return decodeArray(reader, position, context, depth);
  if (tag === 0x07) return decodeMap(reader, position, context, depth);
  if (tag === 0x50) return decodeEnumId(reader, position, context);
  if (tag === 0x51) return decodeUnknownEnum(reader, position, context);
  return decodeTimestamp(reader);
}

function uvarintBytes(value) {
  const bytes = [];
  let rest = value;
  do {
    let byte = Number(rest & 0x7fn);
    rest >>= 7n;
    if (rest > 0n) byte |= 0x80;
    bytes.push(byte);
  } while (rest > 0n);
  return bytes;
}

function zigzagEncode(value) {
  if (value >= 0n) return value << 1n;
  return ((-value) << 1n) - 1n;
}

function lengthPrefixed(bytes) {
  return [...uvarintBytes(BigInt(bytes.length)), ...bytes];
}

function doubleBytes(value) {
  DOUBLE_VIEW.setFloat64(0, value, false);
  return [...new Uint8Array(DOUBLE_VIEW.buffer)];
}

function encodeEnum(value, position, context) {
  const index = dictionaryIndex(context, position.dictionary);
  const current = index.currentByValue.get(value);
  if (current !== undefined) return [0x50, ...uvarintBytes(BigInt(current.id))];
  const deprecated = index.deprecatedByValue.get(value);
  if (deprecated !== undefined) {
    const canonical = index.currentByValue.get(deprecated.canonicalValue);
    return [0x50, ...uvarintBytes(BigInt(canonical.id))];
  }
  return [0x51, ...lengthPrefixed(textToUtf8(value))];
}

function encodeValue(value, position, context) {
  if (value === null) return [0x00];
  const type = typeof value;
  if (type === "boolean") return [value ? 0x02 : 0x01];
  if (type === "bigint") return [0x03, ...uvarintBytes(zigzagEncode(value))];
  if (type === "number") return [0x04, ...doubleBytes(value)];
  if (type === "string") {
    if (position.type === "timestamp") return [0x60, ...uvarintBytes(zigzagEncode(BigInt(timestampToEpochMs(value))))];
    if (position.type === "enum") return encodeEnum(value, position, context);
    return [0x05, ...lengthPrefixed(textToUtf8(value))];
  }
  if (Array.isArray(value)) {
    const items = position.items ?? ANY_POSITION;
    const parts = [0x06, ...uvarintBytes(BigInt(value.length))];
    for (const item of value) parts.push(...encodeValue(item, items, context));
    return parts;
  }
  if (value instanceof Map) {
    const names = [...value.keys()].sort(compareCodeUnitOrder);
    const parts = [0x07, ...uvarintBytes(BigInt(names.length))];
    for (const name of names) {
      parts.push(...lengthPrefixed(textToUtf8(name)));
      parts.push(...encodeValue(value.get(name), memberPosition(position, name, context), context));
    }
    return parts;
  }
  throw new Error("ce1: value is not a canonical typed value");
}

export function encodeCe1(input, options = {}) {
  const context = canonicalContext(options);
  const root = rootPosition(options.recordType, context);
  const value = normalizeCanonicalValue(input, root, context);
  return Uint8Array.from(encodeValue(value, root, context));
}

export function decodeCe1(input, options = {}) {
  const bytes = input instanceof Uint8Array ? input : textToUtf8(input);
  const context = canonicalContext(options);
  const root = rootPosition(options.recordType, context);
  const reader = { bytes, index: 0 };
  const value = decodeValue(reader, root, context, 1);
  if (reader.index !== bytes.length) refuse("CE1_TRAILING_BYTES_REJECTED");
  return value;
}

export { CanonicalEncodingRefusal };
