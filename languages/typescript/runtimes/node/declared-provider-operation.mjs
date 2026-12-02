import path from "node:path";
import { pathToFileURL } from "node:url";

const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);

function literalValue(value) {
  if (value === undefined || value === null) return value;
  if (Array.isArray(value)) return value;
  if (isObject(value)) return structuredClone(value);
  return value;
}

function select(value, pathText) {
  if (value === undefined || value === null) return undefined;
  if (typeof pathText !== "string" || pathText.length === 0) return value;
  let current = value;
  for (const segment of pathText.split(".")) {
    if (current === undefined || current === null) return undefined;
    current = Array.isArray(current) && /^\d+$/.test(segment) ? current[Number(segment)] : current[segment];
  }
  return current;
}

function readComputed(target, selector) {
  if (target === undefined || target === null) return undefined;
  if (typeof selector === "number") return target[selector];
  if (typeof selector === "string") return target[selector];
  return target;
}
function evaluate(expression, scope, input) {
  if (!isObject(expression)) return literalValue(expression);
  const op = expression.op;
  if (op === "path") {
    const source = expression.from === "input" ? input : scope;
    return select(source, expression.path);
  }
  if (op === "literal") return literalValue(expression.value);
  if (op === "array") return (Array.isArray(expression.items) ? expression.items : []).map(item => evaluate(item, scope, input));
  if (op === "join") {
    const values = evaluate(expression.value, scope, input);
    const separator = typeof expression.separator === "string" ? expression.separator : "";
    return (Array.isArray(values) ? values : []).join(separator);
  }
  throw new Error("DECLARED_PROVIDER_EXPRESSION_UNSUPPORTED:" + String(op));
}

function evaluateArguments(argumentsValue, scope, input) {
  if (!Array.isArray(argumentsValue)) return [];
  return argumentsValue.map(item => evaluate(item, scope, input));
}

function moduleSpecifier(entry, sdaRoot) {
  const reference = entry.module ?? entry.providerModule;
  if (typeof reference !== "string" || reference.length === 0) {
    throw new Error("SEMANTIC_EXECUTION_GRAPH_PROVIDER_DECLARATION_INVALID");
  }
  if (reference.startsWith("file:")) return reference;
  if (path.isAbsolute(reference)) return pathToFileURL(reference).href;
  if (reference.startsWith(".") || reference.includes("/")) {
    const root = typeof entry.providerModuleRoot === "string" ? entry.providerModuleRoot : sdaRoot;
    if (typeof root !== "string" || root.length === 0) {
      throw new Error("SEMANTIC_EXECUTION_GRAPH_SDA_ROOT_MISSING");
    }
    return pathToFileURL(path.isAbsolute(root) ? path.resolve(root, reference) : path.resolve(root, reference)).href;
  }
  return reference;
}

async function loadExport(entry, context) {
  const imported = await import(moduleSpecifier(entry, context?.sdaRoot));
  const exportName = entry.export ?? entry.providerExport;
  if (typeof exportName !== "string" || exportName.length === 0) {
    throw new Error("SEMANTIC_EXECUTION_GRAPH_PROVIDER_DECLARATION_INVALID");
  }
  const exported = imported[exportName] ?? imported?.default?.[exportName];
  if (typeof exported !== "function") {
    throw new Error(`SEMANTIC_EXECUTION_GRAPH_PROVIDER_EXPORT_MISSING: '${exportName}'`);
  }
  return exported;
}

function factoryHost(configuration, context) {
  const declaredOverrides = isObject(configuration?.effectContextOverrides) ? configuration.effectContextOverrides : undefined;
  const declaredEffectContext = isObject(configuration?.effectContext) ? configuration.effectContext : undefined;
  if (declaredOverrides === undefined && declaredEffectContext === undefined) return context;
  return {
    ...context,
    ...(declaredOverrides === undefined ? {} : {
      effectContextOverrides: {
        ...declaredOverrides,
        ...(isObject(context?.effectContextOverrides) ? context.effectContextOverrides : {})
      }
    }),
    ...(declaredEffectContext === undefined ? {} : {
      effectContext: { ...declaredEffectContext, ...(isObject(context?.effectContext) ? context.effectContext : {}) }
    })
  };
}

async function resolveCredential(parameter, input, context) {
  const dataSourceSpec = isObject(parameter.dataSource) ? parameter.dataSource : undefined;
  const dataSource = dataSourceSpec && typeof dataSourceSpec.idPath === "string"
    ? select(input, dataSourceSpec.idPath) : input;
  const connectionPath = parameter.connectionPath;
  if (isObject(dataSource) && typeof connectionPath === "string"
    && typeof dataSource[connectionPath] === "string" && dataSource[connectionPath].length > 0) {
    return dataSource[connectionPath];
  }
  const resolver = context?.resolveProviderCredential ?? context?.resolveCredential;
  if (typeof resolver !== "function") throw new Error("DECLARED_PROVIDER_CREDENTIAL_RESOLVER_MISSING:" + parameter.name);
  const value = await resolver(parameter, input);
  if (typeof value !== "string" || value.length === 0) {
    throw new Error("DECLARED_PROVIDER_CREDENTIAL_NOT_RESOLVED:" + parameter.name);
  }
  return value;
}

// The configuration source reads only the invoking cell's port binding configuration.
function selectBindingConfiguration(graphContext, pathText, name) {
  const configuration = graphContext?.configuration?.binding?.configuration;
  if (!isObject(configuration)) throw new Error("DECLARED_PROVIDER_CONFIGURATION_ABSENT:" + name);
  const value = select(configuration, pathText);
  if (value === undefined || value === null) throw new Error("DECLARED_PROVIDER_CONFIGURATION_VALUE_MISSING:" + name);
  return value;
}

async function createOperationProvider(entry, operation, configuration, context) {
  const exported = await loadExport(entry, context);
  return async function declaredOperationProvider(input, graphContext) {
    const scope = {};
    for (const parameter of Array.isArray(operation.parameters) ? operation.parameters : []) {
      if (!isObject(parameter) || typeof parameter.name !== "string") {
        throw new Error("DECLARED_PROVIDER_PARAMETER_NAME_MISSING");
      }
      if (parameter.source === "input" || parameter.source === "configuration") {
        const pathText = parameter.path ?? parameter.name;
        let value = parameter.source === "input"
          ? select(input, pathText) : selectBindingConfiguration(graphContext, pathText, parameter.name);
        if (parameter.encoding === "json-text" && typeof value !== "string") value = JSON.stringify(value);
        scope[parameter.name] = value;
      } else if (parameter.source === "credential") {
        scope[parameter.name] = await resolveCredential(parameter, input, context);
      } else {
        throw new Error("DECLARED_PROVIDER_PARAMETER_SOURCE_UNSUPPORTED:" + String(parameter.source));
      }
    }
    // Every bound resource is released, in reverse order, whether the
    // program completes or refuses part way through.
    const releases = [];
    try {
      for (const instruction of Array.isArray(operation.program) ? operation.program : []) {
        if (!isObject(instruction) || typeof instruction.invocation !== "string") {
          throw new Error("DECLARED_PROVIDER_INVOCATION_MISSING");
        }
        const args = evaluateArguments(instruction.arguments, scope, input);
        let value;
        if (instruction.invocation.startsWith("new ")) {
          const name = instruction.invocation.slice(4).trim();
          const exportName = entry.export ?? entry.providerExport;
          if (name !== exportName && name !== exported.name) {
            throw new Error("DECLARED_PROVIDER_CONSTRUCTOR_MISSING:" + name);
          }
          value = Reflect.construct(exported, args);
        } else if (!instruction.invocation.includes(".")) {
          value = exported(...args);
          if (instruction.await === true) value = await value;
        } else {
          const segments = instruction.invocation.split(".");
          if (segments.length < 2) throw new Error("DECLARED_PROVIDER_INVOCATION_INVALID:" + instruction.invocation);
          let current = scope[segments[0]];
          if (current === undefined || current === null) throw new Error("DECLARED_PROVIDER_TARGET_MISSING:" + segments[0]);
          for (let index = 1; index < segments.length; index += 1) {
            const segment = segments[index];
            if (index + 1 < segments.length && segments[index + 1] === "$write") {
              current[segment] = args[0];
              value = args[0];
              break;
            }
            if (segment === "$computed") {
              if (segments[index + 1] !== "$read") throw new Error("DECLARED_PROVIDER_COMPUTED_INVOCATION_INVALID:" + instruction.invocation);
              const selector = evaluate(instruction.selector, scope, input);
              value = readComputed(current, selector);
              break;
            }
            if (index === segments.length - 1) {
              if (typeof current[segment] !== "function") throw new Error("DECLARED_PROVIDER_METHOD_MISSING:" + segment);
              value = current[segment](...args);
              if (instruction.await === true) value = await value;
              break;
            }
            current = current[segment];
          }
        }
        if (typeof instruction.bind === "string" && instruction.bind.length > 0) {
          scope[instruction.bind] = value;
          if (isObject(instruction.release)) releases.push([instruction.bind, instruction.release]);
        }
      }
    } finally {
      for (let index = releases.length - 1; index >= 0; index -= 1) {
        const [name, release] = releases[index];
        const segments = String(release.invocation).split(".");
        let current = name === undefined ? undefined : scope[name];
        for (let segmentIndex = 1; segmentIndex < segments.length; segmentIndex += 1) {
          const segment = segments[segmentIndex];
          if (segmentIndex === segments.length - 1) {
            if (current && typeof current[segment] === "function") {
              let result = current[segment]();
              if (release.await === true) result = await result;
            }
          } else {
            current = current?.[segment];
          }
        }
      }
    }
    const result = isObject(operation.result) ? operation.result : {};
    const from = typeof result.from === "string" ? result.from : "value";
    let value = scope[from];
    if (result.encoding === "json-text" && typeof value === "string") value = JSON.parse(value);
    return { outcomeValue: value };
  };
}

export async function resolveDeclaredProvider(entry, configuration, context) {
  if (Array.isArray(entry.operations) && entry.operations.length > 0) {
    if (!isObject(entry.operations[0])) throw new Error("SEMANTIC_EXECUTION_GRAPH_PROVIDER_DECLARATION_INVALID");
    return createOperationProvider(entry, entry.operations[0], configuration, context);
  }
  const exported = await loadExport(entry, context);
  return entry.factory === true ? exported(factoryHost(configuration, context)) : exported;
}

export async function resolveDeclaredProviders(configuration, context, baseProviders, requiredProfiles = null) {
  const providers = { ...(baseProviders ?? {}) };
  const declared = Array.isArray(configuration?.providers) ? configuration.providers : [];
  const declaredIds = new Set();
  const unavailable = new Map();
  for (const entry of declared) {
    if (!isObject(entry)) continue;
    if (typeof entry.language === "string" && entry.language !== "node") {
      if (typeof entry.providerProfileId === "string" && entry.providerProfileId.length > 0) {
        unavailable.set(entry.providerProfileId, entry.language);
      }
      continue;
    }
    if (entry.type !== undefined && entry.method !== undefined
      && entry.module === undefined && entry.providerModule === undefined) continue;
    const declaredModule = entry.module ?? entry.providerModule;
    if (typeof declaredModule === "string" && declaredModule.endsWith(".py")) continue;
    const profileId = entry.providerProfileId;
    if (typeof profileId !== "string" || profileId.length === 0) {
      throw new Error("SEMANTIC_EXECUTION_GRAPH_PROVIDER_DECLARATION_INVALID");
    }
    if (declaredIds.has(profileId) || Object.prototype.hasOwnProperty.call(providers, profileId)) {
      throw new Error("PROVIDER_AUTHORITY_DUPLICATE:" + profileId);
    }
    declaredIds.add(profileId);
    providers[profileId] = await resolveDeclaredProvider(entry, configuration, context);
  }
  for (const [profileId, declaredLanguage] of unavailable) {
    if (Object.prototype.hasOwnProperty.call(providers, profileId)) continue;
    if (requiredProfiles !== null && !requiredProfiles.has(profileId)) continue;
    throw new Error(
      `PROVIDER_LANGUAGE_UNAVAILABLE: '${profileId}' is declared for '${declaredLanguage}', not 'node'.`
    );
  }
  return providers;
}
