import fs from "node:fs";
import path from "node:path";
import { Ajv2020, type ErrorObject } from "ajv/dist/2020.js";
import type {
  SchemaAdmissionError,
  SchemaAdmissionPort,
  SchemaAdmissionResult
} from "../../ports/conformance/schema-admission.js";

function normalizeError(error: ErrorObject): SchemaAdmissionError {
  return {
    instancePath: error.instancePath,
    message: error.message ?? "schema constraint was not satisfied"
  };
}

export class AjvSchemaAdmission implements SchemaAdmissionPort {
  private validator: Ajv2020 | null = null;

  constructor(private readonly schemasDirectory: string) {}

  listSchemaFiles(): readonly string[] {
    return fs.readdirSync(this.schemasDirectory)
      .filter((file) => file.endsWith(".schema.json"))
      .sort();
  }

  validate(instance: unknown, schemaFilename: string): SchemaAdmissionResult {
    const validate = this.createValidator().getSchema(schemaFilename);
    if (!validate) throw new Error(`Unknown schema: ${schemaFilename}`);
    const result = validate(instance);
    if (typeof result !== "boolean") throw new Error(`Schema '${schemaFilename}' requires asynchronous admission.`);
    const valid = result;
    return {
      valid,
      errors: valid ? [] : (validate.errors ?? []).map(normalizeError)
    };
  }

  unresolvedSchemaFiles(): readonly string[] {
    const validator = this.createValidator();
    return this.listSchemaFiles().filter((file) => !validator.getSchema(file));
  }

  private createValidator(): Ajv2020 {
    if (this.validator) return this.validator;
    const validator = new Ajv2020({ strict: false, allErrors: true });
    for (const file of this.listSchemaFiles()) {
      const schema = JSON.parse(fs.readFileSync(path.join(this.schemasDirectory, file), "utf8")) as Record<string, unknown>;
      validator.addSchema({ ...schema, $id: file }, file);
    }
    this.validator = validator;
    return validator;
  }
}
