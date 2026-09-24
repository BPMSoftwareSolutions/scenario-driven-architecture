const MAX_DEPTH = 64;
const MAX_SAFE_INTEGER = 9007199254740991;
const INTEGER_BAND_LIMIT = 1e21;
const MS_PER_DAY = 86400000;
const TEXT_ENCODER = new TextEncoder();
const SHORT_ESCAPES = new Map([[0x08, "\\b"], [0x09, "\\t"], [0x0a, "\\n"], [0x0c, "\\f"], [0x0d, "\\r"]]);
const TIMESTAMP_PATTERN = /^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})(?:\.([0-9]{1,9}))?(?:Z|\+00:00)$/;

export class CanonicalEncodingRefusal extends Error {
  constructor(code, detail) {
    super(detail === undefined ? code : `${code}: ${detail}`);
    this.name = "CanonicalEncodingRefusal";
    this.code = code;
  }
}

function refuse(code, detail) {
  throw new CanonicalEncodingRefusal(code, detail);
}

export function textHasLoneSurrogate(text) {
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const low = text.charCodeAt(index + 1);
      if (!(low >= 0xdc00 && low <= 0xdfff)) return true;
      index += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return true;
    }
  }
  return false;
}

export function textToUtf8(text) {
  if (textHasLoneSurrogate(text)) refuse("CANONICAL_RECORD_UTF8_INVALID", "lone surrogate in input text");
  return TEXT_ENCODER.encode(text);
}

function decodeUtf8(bytes) {
  let text = "";
  let index = 0;
  while (index < bytes.length) {
    const first = bytes[index];
    if (first < 0x80) {
      text += String.fromCharCode(first);
      index += 1;
      continue;
    }
    let length;
    let codePoint;
    if (first >= 0xc2 && first <= 0xdf) {
      length = 2;
      codePoint = first & 0x1f;
    } else if (first >= 0xe0 && first <= 0xef) {
      length = 3;
      codePoint = first & 0x0f;
    } else if (first >= 0xf0 && first <= 0xf4) {
      length = 4;
      codePoint = first & 0x07;
    } else {
      return null;
    }
    if (index + length > bytes.length) return null;
    for (let offset = 1; offset < length; offset += 1) {
      const continuation = bytes[index + offset];
      if (continuation < 0x80 || continuation > 0xbf) return null;
      codePoint = (codePoint << 6) | (continuation & 0x3f);
    }
    if (length === 2 && codePoint < 0x80) return null;
    if (length === 3 && codePoint < 0x800) return null;
    if (length === 4 && codePoint < 0x10000) return null;
    if (codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)) return null;
    if (codePoint < 0x10000) {
      text += String.fromCharCode(codePoint);
    } else {
      const combined = codePoint - 0x10000;
      text += String.fromCharCode(0xd800 + (combined >> 10), 0xdc00 + (combined & 0x3ff));
    }
    index += length;
  }
  return text;
}

export function utf8ToText(bytes, code) {
  if (!(bytes instanceof Uint8Array)) refuse(code, "input must be text or bytes");
  const text = decodeUtf8(bytes);
  if (text === null) refuse(code, "invalid UTF-8");
  return text;
}

function isDigit(char) {
  return char >= "0" && char <= "9";
}

function numberFromToken(token) {
  const value = Number(token);
  if (!Number.isFinite(value)) refuse("CANONICAL_RECORD_NUMBER_NOT_FINITE", token);
  if (value === 0) return 0n;
  if (Number.isInteger(value)) {
    const magnitude = Math.abs(value);
    if (magnitude <= MAX_SAFE_INTEGER) return BigInt(value);
    if (magnitude < INTEGER_BAND_LIMIT) refuse("CANONICAL_RECORD_INTEGER_OUT_OF_RANGE", token);
  }
  return value;
}

class TokenReader {
  constructor(text) {
    this.text = text;
    this.index = 0;
  }

  malformed(detail) {
    refuse("CANONICAL_RECORD_JSON_MALFORMED", detail);
  }

  skipWhitespace() {
    const text = this.text;
    while (this.index < text.length) {
      const unit = text.charCodeAt(this.index);
      if (unit === 0x20 || unit === 0x09 || unit === 0x0a || unit === 0x0d) this.index += 1;
      else break;
    }
  }

  parseDocument() {
    this.skipWhitespace();
    if (this.index >= this.text.length) this.malformed("empty input");
    const value = this.parseValue(1);
    this.skipWhitespace();
    if (this.index !== this.text.length) this.malformed("trailing content");
    return value;
  }

  parseValue(depth) {
    this.skipWhitespace();
    const char = this.text[this.index];
    if (char === "{") return this.parseObject(depth);
    if (char === "[") return this.parseArray(depth);
    if (char === "\"") return this.parseString();
    if (char === "t") {
      this.expectLiteral("true");
      return true;
    }
    if (char === "f") {
      this.expectLiteral("false");
      return false;
    }
    if (char === "n") {
      this.expectLiteral("null");
      return null;
    }
    if (char === "-" || isDigit(char)) return this.parseNumber();
    this.malformed(`unexpected token at ${this.index}`);
    return undefined;
  }

  expectLiteral(literal) {
    if (!this.text.startsWith(literal, this.index)) this.malformed(`expected ${literal}`);
    this.index += literal.length;
  }

  parseNumber() {
    const text = this.text;
    const start = this.index;
    if (text[this.index] === "-") this.index += 1;
    if (text[this.index] === "0") {
      this.index += 1;
    } else if (isDigit(text[this.index])) {
      while (isDigit(text[this.index])) this.index += 1;
    } else {
      this.malformed("number integer part");
    }
    if (text[this.index] === ".") {
      this.index += 1;
      if (!isDigit(text[this.index])) this.malformed("number fraction");
      while (isDigit(text[this.index])) this.index += 1;
    }
    if (text[this.index] === "e" || text[this.index] === "E") {
      this.index += 1;
      if (text[this.index] === "+" || text[this.index] === "-") this.index += 1;
      if (!isDigit(text[this.index])) this.malformed("number exponent");
      while (isDigit(text[this.index])) this.index += 1;
    }
    return numberFromToken(text.slice(start, this.index));
  }

  parseString() {
    this.index += 1;
    let value = "";
    for (;;) {
      if (this.index >= this.text.length) this.malformed("unterminated string");
      const unit = this.text.charCodeAt(this.index);
      if (unit === 0x22) {
        this.index += 1;
        return value;
      }
      if (unit === 0x5c) {
        value += this.parseEscape();
        continue;
      }
      if (unit < 0x20) this.malformed("raw control character in string");
      value += this.text[this.index];
      this.index += 1;
    }
  }

  parseEscape() {
    this.index += 1;
    const char = this.text[this.index];
    if (char === "\"" || char === "\\" || char === "/") {
      this.index += 1;
      return char;
    }
    if (char === "b") {
      this.index += 1;
      return "\b";
    }
    if (char === "f") {
      this.index += 1;
      return "\f";
    }
    if (char === "n") {
      this.index += 1;
      return "\n";
    }
    if (char === "r") {
      this.index += 1;
      return "\r";
    }
    if (char === "t") {
      this.index += 1;
      return "\t";
    }
    if (char === "u") return this.parseUnicodeEscape();
    this.malformed("invalid escape");
    return "";
  }

  readHex4() {
    let value = 0;
    for (let offset = 0; offset < 4; offset += 1) {
      const char = this.text[this.index + offset];
      if (char === undefined) this.malformed("truncated unicode escape");
      const code = char.charCodeAt(0);
      let digit;
      if (code >= 0x30 && code <= 0x39) digit = code - 0x30;
      else if (code >= 0x41 && code <= 0x46) digit = code - 0x41 + 10;
      else if (code >= 0x61 && code <= 0x66) digit = code - 0x61 + 10;
      else this.malformed("invalid unicode escape");
      value = (value << 4) | digit;
    }
    this.index += 4;
    return value;
  }

  parseUnicodeEscape() {
    this.index += 1;
    const unit = this.readHex4();
    if (unit >= 0xd800 && unit <= 0xdbff) {
      if (this.text[this.index] !== "\\" || this.text[this.index + 1] !== "u") refuse("CANONICAL_RECORD_LONE_SURROGATE_REJECTED", "high surrogate not followed by a low surrogate escape");
      this.index += 2;
      const low = this.readHex4();
      if (low < 0xdc00 || low > 0xdfff) refuse("CANONICAL_RECORD_LONE_SURROGATE_REJECTED", "high surrogate not followed by a low surrogate escape");
      const codePoint = 0x10000 + ((unit - 0xd800) << 10) + (low - 0xdc00);
      return String.fromCodePoint(codePoint);
    }
    if (unit >= 0xdc00 && unit <= 0xdfff) refuse("CANONICAL_RECORD_LONE_SURROGATE_REJECTED", "lone low surrogate escape");
    return String.fromCharCode(unit);
  }

  parseArray(depth) {
    if (depth > MAX_DEPTH) refuse("CANONICAL_RECORD_DEPTH_LIMIT_EXCEEDED");
    this.index += 1;
    const items = [];
    this.skipWhitespace();
    if (this.text[this.index] === "]") {
      this.index += 1;
      return items;
    }
    for (;;) {
      items.push(this.parseValue(depth + 1));
      this.skipWhitespace();
      const char = this.text[this.index];
      if (char === ",") {
        this.index += 1;
        continue;
      }
      if (char === "]") {
        this.index += 1;
        return items;
      }
      this.malformed("unterminated array");
    }
  }

  parseObject(depth) {
    if (depth > MAX_DEPTH) refuse("CANONICAL_RECORD_DEPTH_LIMIT_EXCEEDED");
    this.index += 1;
    const members = new Map();
    this.skipWhitespace();
    if (this.text[this.index] === "}") {
      this.index += 1;
      return members;
    }
    for (;;) {
      this.skipWhitespace();
      if (this.text[this.index] !== "\"") this.malformed("member name must be a string");
      const name = this.parseString();
      if (members.has(name)) refuse("CANONICAL_RECORD_DUPLICATE_KEY_REJECTED", name);
      this.skipWhitespace();
      if (this.text[this.index] !== ":") this.malformed("missing member colon");
      this.index += 1;
      members.set(name, this.parseValue(depth + 1));
      this.skipWhitespace();
      const char = this.text[this.index];
      if (char === ",") {
        this.index += 1;
        continue;
      }
      if (char === "}") {
        this.index += 1;
        return members;
      }
      this.malformed("unterminated object");
    }
  }
}

function inputToText(input) {
  if (typeof input === "string") {
    textToUtf8(input);
    return input;
  }
  if (input instanceof Uint8Array) return utf8ToText(input, "CANONICAL_RECORD_UTF8_INVALID");
  refuse("CANONICAL_RECORD_UTF8_INVALID", "input must be text or bytes");
  return "";
}

export function readCanonicalRecord(input) {
  return new TokenReader(inputToText(input)).parseDocument();
}

export function writeCanonicalRecord(value) {
  return writeValue(value);
}

export function normalizeCanonicalRecord(input, options = {}) {
  const context = canonicalContext(options);
  const root = rootPosition(options.recordType, context);
  return writeValue(normalizeCanonicalValue(readCanonicalRecord(input), root, context));
}

export function canonicalContext(options = {}) {
  return {
    recordTypes: options.recordTypes ?? {},
    dictionaries: options.dictionaries ?? {},
    dictionaryIndexes: new Map()
  };
}

export function rootPosition(recordType, context) {
  if (recordType === undefined || recordType === null || recordType === "any") return ANY_POSITION;
  const declaration = context.recordTypes[recordType];
  if (declaration === undefined) throw new Error(`canonical-record: undeclared record type ${recordType}`);
  return { type: "record", recordType };
}

export function memberPosition(position, name, context) {
  if (position.type !== "record") return ANY_POSITION;
  const field = context.recordTypes[position.recordType].fields[name];
  return field ?? ANY_POSITION;
}

export function dictionaryIndex(context, name) {
  let index = context.dictionaryIndexes.get(name);
  if (index === undefined) {
    const dictionary = context.dictionaries[name];
    if (dictionary === undefined) throw new Error(`canonical-record: undeclared dictionary ${name}`);
    const byId = new Map();
    const currentByValue = new Map();
    const deprecatedByValue = new Map();
    for (const entry of dictionary.entries) {
      byId.set(BigInt(entry.id), entry);
      if (entry.status === "current") currentByValue.set(entry.value, entry);
      else deprecatedByValue.set(entry.value, entry);
    }
    index = { byId, currentByValue, deprecatedByValue };
    context.dictionaryIndexes.set(name, index);
  }
  return index;
}

const ANY_POSITION = Object.freeze({ type: "any" });

function normalizeAny(value, context) {
  if (Array.isArray(value)) return value.map(item => normalizeAny(item, context));
  if (value instanceof Map) {
    const members = new Map();
    for (const [name, member] of value) members.set(name, normalizeAny(member, context));
    return members;
  }
  return value;
}

function normalizeEnumValue(value, dictionary, context) {
  const index = dictionaryIndex(context, dictionary);
  if (index.currentByValue.has(value)) return value;
  const deprecated = index.deprecatedByValue.get(value);
  if (deprecated !== undefined) return deprecated.canonicalValue;
  return value;
}

export function normalizeCanonicalValue(value, position, context) {
  if (value === null) return null;
  if (position.type === "any") return normalizeAny(value, context);
  if (position.type === "timestamp") {
    if (typeof value !== "string") refuse("CANONICAL_RECORD_TIMESTAMP_REJECTED");
    return normalizeTimestamp(value);
  }
  if (position.type === "enum") {
    if (typeof value !== "string") refuse("CANONICAL_RECORD_ENUM_VALUE_REJECTED");
    return normalizeEnumValue(value, position.dictionary, context);
  }
  if (position.type === "array") {
    if (!Array.isArray(value)) refuse("CANONICAL_RECORD_FIELD_TYPE_REJECTED");
    const items = position.items ?? ANY_POSITION;
    return value.map(item => normalizeCanonicalValue(item, items, context));
  }
  if (position.type === "record") {
    if (!(value instanceof Map)) refuse("CANONICAL_RECORD_FIELD_TYPE_REJECTED");
    const members = new Map();
    for (const [name, member] of value) members.set(name, normalizeCanonicalValue(member, memberPosition(position, name, context), context));
    return members;
  }
  throw new Error(`canonical-record: unknown position type ${position.type}`);
}

export function compareCodeUnitOrder(left, right) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function writeValue(value) {
  if (value === null) return "null";
  const type = typeof value;
  if (type === "boolean") return value ? "true" : "false";
  if (type === "bigint") return value.toString();
  if (type === "number") return writeDouble(value);
  if (type === "string") return writeString(value);
  if (Array.isArray(value)) return `[${value.map(writeValue).join(",")}]`;
  if (value instanceof Map) return writeMap(value);
  throw new Error("canonical-record: value is not a canonical typed value");
}

function writeMap(members) {
  const names = [...members.keys()].sort(compareCodeUnitOrder);
  const parts = [];
  for (const name of names) parts.push(`${writeString(name)}:${writeValue(members.get(name))}`);
  return `{${parts.join(",")}}`;
}

function writeDouble(value) {
  if (!Number.isFinite(value)) refuse("CANONICAL_RECORD_NUMBER_NOT_FINITE");
  return String(value);
}

function writeString(value) {
  let out = "\"";
  for (let index = 0; index < value.length; index += 1) {
    const unit = value.charCodeAt(index);
    if (unit === 0x22) out += "\\\"";
    else if (unit === 0x5c) out += "\\\\";
    else if (unit < 0x20) out += SHORT_ESCAPES.get(unit) ?? `\\u${unit.toString(16).padStart(4, "0")}`;
    else out += value[index];
  }
  return `${out}"`;
}

function isLeapYear(year) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function daysInMonth(year, month) {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

export function normalizeTimestamp(text) {
  const match = TIMESTAMP_PATTERN.exec(text);
  if (match === null) refuse("CANONICAL_RECORD_TIMESTAMP_REJECTED", text);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (year < 1 || month < 1 || month > 12) refuse("CANONICAL_RECORD_TIMESTAMP_REJECTED", text);
  if (day < 1 || day > daysInMonth(year, month)) refuse("CANONICAL_RECORD_TIMESTAMP_REJECTED", text);
  if (hour > 23 || minute > 59 || second > 59) refuse("CANONICAL_RECORD_TIMESTAMP_REJECTED", text);
  const fraction = (match[7] ?? "").padEnd(3, "0").slice(0, 3);
  return `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}.${fraction}Z`;
}

function daysFromCivil(year, month, day) {
  const adjustedYear = year - (month <= 2 ? 1 : 0);
  const era = Math.floor(adjustedYear / 400);
  const yearOfEra = adjustedYear - era * 400;
  const dayOfYear = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const dayOfEra = yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear;
  return era * 146097 + dayOfEra - 719468;
}

function civilFromDays(days) {
  const shifted = days + 719468;
  const era = Math.floor(shifted / 146097);
  const dayOfEra = shifted - era * 146097;
  const yearOfEra = Math.floor((dayOfEra - Math.floor(dayOfEra / 1460) + Math.floor(dayOfEra / 36524) - Math.floor(dayOfEra / 146096)) / 365);
  const year = yearOfEra + era * 400;
  const dayOfYear = dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));
  const monthPrime = Math.floor((5 * dayOfYear + 2) / 153);
  const day = dayOfYear - Math.floor((153 * monthPrime + 2) / 5) + 1;
  const month = monthPrime + (monthPrime < 10 ? 3 : -9);
  return { year: year + (month <= 2 ? 1 : 0), month, day };
}

export function timestampToEpochMs(text) {
  const canonical = normalizeTimestamp(text);
  const match = TIMESTAMP_PATTERN.exec(canonical);
  const days = daysFromCivil(Number(match[1]), Number(match[2]), Number(match[3]));
  return days * MS_PER_DAY
    + Number(match[4]) * 3600000
    + Number(match[5]) * 60000
    + Number(match[6]) * 1000
    + Number(match[7]);
}

export function epochMsToTimestamp(milliseconds) {
  const days = Math.floor(milliseconds / MS_PER_DAY);
  let rest = milliseconds - days * MS_PER_DAY;
  const { year, month, day } = civilFromDays(days);
  const hour = Math.floor(rest / 3600000);
  rest -= hour * 3600000;
  const minute = Math.floor(rest / 60000);
  rest -= minute * 60000;
  const second = Math.floor(rest / 1000);
  const millisecond = rest - second * 1000;
  const pad = (value, width) => String(value).padStart(width, "0");
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}T${pad(hour, 2)}:${pad(minute, 2)}:${pad(second, 2)}.${pad(millisecond, 3)}Z`;
}
