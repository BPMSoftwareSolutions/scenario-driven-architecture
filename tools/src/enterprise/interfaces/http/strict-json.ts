export class StrictJsonError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StrictJsonError";
  }
}

class StrictJsonParser {
  private index = 0;

  constructor(private readonly source: string, private readonly maximumDepth: number) {}

  parse(): unknown {
    this.whitespace();
    const value = this.value(0);
    this.whitespace();
    if (this.index !== this.source.length) throw new StrictJsonError(`Unexpected token at byte ${this.index}.`);
    return value;
  }

  private value(depth: number): unknown {
    if (depth > this.maximumDepth) throw new StrictJsonError(`JSON nesting exceeds ${this.maximumDepth}.`);
    this.whitespace();
    const token = this.source[this.index];
    if (token === "{") return this.object(depth + 1);
    if (token === "[") return this.array(depth + 1);
    if (token === "\"") return this.string();
    if (token === "t" && this.source.slice(this.index, this.index + 4) === "true") {
      this.index += 4;
      return true;
    }
    if (token === "f" && this.source.slice(this.index, this.index + 5) === "false") {
      this.index += 5;
      return false;
    }
    if (token === "n" && this.source.slice(this.index, this.index + 4) === "null") {
      this.index += 4;
      return null;
    }
    if (token === "-" || (token !== undefined && token >= "0" && token <= "9")) return this.number();
    throw new StrictJsonError(`Expected a JSON value at byte ${this.index}.`);
  }

  private object(depth: number): Readonly<Record<string, unknown>> {
    this.index += 1;
    this.whitespace();
    const result: Record<string, unknown> = {};
    const keys = new Set<string>();
    if (this.source[this.index] === "}") {
      this.index += 1;
      return result;
    }
    while (true) {
      if (this.source[this.index] !== "\"") throw new StrictJsonError(`Expected an object property at byte ${this.index}.`);
      const key = this.string();
      if (keys.has(key)) throw new StrictJsonError(`Duplicate object property '${key}' is not admitted.`);
      keys.add(key);
      this.whitespace();
      if (this.source[this.index] !== ":") throw new StrictJsonError(`Expected ':' at byte ${this.index}.`);
      this.index += 1;
      Object.defineProperty(result, key, {
        value: this.value(depth),
        enumerable: true,
        configurable: true,
        writable: true
      });
      this.whitespace();
      const delimiter = this.source[this.index];
      if (delimiter === "}") {
        this.index += 1;
        return result;
      }
      if (delimiter !== ",") throw new StrictJsonError(`Expected ',' or '}' at byte ${this.index}.`);
      this.index += 1;
      this.whitespace();
    }
  }

  private array(depth: number): readonly unknown[] {
    this.index += 1;
    this.whitespace();
    const result: unknown[] = [];
    if (this.source[this.index] === "]") {
      this.index += 1;
      return result;
    }
    while (true) {
      result.push(this.value(depth));
      this.whitespace();
      const delimiter = this.source[this.index];
      if (delimiter === "]") {
        this.index += 1;
        return result;
      }
      if (delimiter !== ",") throw new StrictJsonError(`Expected ',' or ']' at byte ${this.index}.`);
      this.index += 1;
    }
  }

  private string(): string {
    const start = this.index;
    this.index += 1;
    while (this.index < this.source.length) {
      const code = this.source.charCodeAt(this.index);
      if (code === 0x22) {
        this.index += 1;
        try {
          return JSON.parse(this.source.slice(start, this.index)) as string;
        } catch {
          throw new StrictJsonError(`Invalid JSON string at byte ${start}.`);
        }
      }
      if (code < 0x20) throw new StrictJsonError(`Unescaped control character at byte ${this.index}.`);
      if (code === 0x5c) {
        this.index += 1;
        const escape = this.source[this.index];
        if (escape === "u") {
          const hex = this.source.slice(this.index + 1, this.index + 5);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new StrictJsonError(`Invalid Unicode escape at byte ${this.index}.`);
          this.index += 5;
          continue;
        }
        if (!escape || !'"\\/bfnrt'.includes(escape)) throw new StrictJsonError(`Invalid escape at byte ${this.index}.`);
      }
      this.index += 1;
    }
    throw new StrictJsonError(`Unterminated JSON string at byte ${start}.`);
  }

  private number(): number {
    const match = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/.exec(this.source.slice(this.index));
    if (!match) throw new StrictJsonError(`Invalid JSON number at byte ${this.index}.`);
    this.index += match[0].length;
    const value = Number(match[0]);
    if (!Number.isFinite(value)) throw new StrictJsonError(`Non-finite JSON number at byte ${this.index - match[0].length}.`);
    return value;
  }

  private whitespace(): void {
    while (this.index < this.source.length && /[\u0009\u000a\u000d\u0020]/.test(this.source[this.index] ?? "")) {
      this.index += 1;
    }
  }
}

export function parseStrictJson(source: string, maximumDepth: number): unknown {
  if (!Number.isSafeInteger(maximumDepth) || maximumDepth < 1) throw new Error("maximumDepth must be a positive safe integer.");
  return new StrictJsonParser(source, maximumDepth).parse();
}
