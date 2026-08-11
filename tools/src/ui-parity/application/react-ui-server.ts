import fs from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { AddressInfo } from "node:net";
import type { JsonRecord } from "../../consumer-projection/model/consumer-workspace-facts.js";

function readJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(file, "utf8")) as T;
}

function contentType(file: string): string {
  if (file.endsWith(".html")) return "text/html; charset=utf-8";
  if (file.endsWith(".mjs") || file.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (file.endsWith(".css")) return "text/css; charset=utf-8";
  if (file.endsWith(".json")) return "application/json; charset=utf-8";
  return "application/octet-stream";
}

function sendJson(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(`${JSON.stringify(value)}\n`);
}

async function body(request: IncomingMessage): Promise<JsonRecord> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as JsonRecord;
}

function safeStatic(root: string, requestPath: string): string | null {
  const resolved = path.resolve(root, `.${requestPath}`);
  return resolved === root || resolved.startsWith(`${root}${path.sep}`) ? resolved : null;
}

export interface ReactUiServerHandle {
  readonly origin: string;
  readonly close: () => Promise<void>;
}

export async function startReactUiServer(options: {
  readonly repositoryRoot: string;
  readonly workspaceRoot: string;
  readonly port?: number;
}): Promise<ReactUiServerHandle> {
  const repositoryRoot = path.resolve(options.repositoryRoot);
  const workspaceRoot = path.resolve(options.workspaceRoot);
  const projectedRoot = path.join(workspaceRoot, "projected");
  const reactRoot = path.join(projectedRoot, "react");
  if (!fs.existsSync(path.join(reactRoot, "index.generated.html"))) {
    throw new Error("React UI projection does not exist. Run project-ui-parity first.");
  }
  const workspace = readJson<JsonRecord>(path.join(workspaceRoot, "consumer-workspace.authority.json"));
  if (typeof workspace.queryCatalog !== "string") throw new Error("React UI query dispatch requires an inspectable query catalog.");
  const queryCatalog = readJson<JsonRecord>(path.resolve(workspaceRoot, workspace.queryCatalog));
  const fixtures = readJson<JsonRecord>(path.join(projectedRoot, "fixtures", "fixtures.json"));
  const bindingBase = pathToFileURL(path.join(reactRoot, "application.generated.mjs")).href;
  const platformModule = await import(pathToFileURL(path.join(repositoryRoot, "languages", "node", "platform", "admitted-consumer-platform.mjs")).href) as {
    readonly default: (baseUrl: string, bindingRef: string) => (input: unknown) => Promise<JsonRecord>;
  };
  const queryModule = await import(pathToFileURL(path.join(repositoryRoot, "languages", "node", "platform", "query-cli.mjs")).href) as {
    readonly runQuery: (catalog: JsonRecord, profile: unknown, queryId: string, params: JsonRecord) => unknown;
  };
  const execute = platformModule.default(bindingBase, "../application-binding.node.json");
  const platformFiles = new Map<string, string>([
    ["/__sda/react/authority-backed-application.mjs", path.join(repositoryRoot, "languages", "react", "runtime", "authority-backed-application.mjs")],
    ["/__sda/react/consumer-ui-semantic-model.mjs", path.join(repositoryRoot, "languages", "react", "runtime", "consumer-ui-semantic-model.mjs")],
    ["/__sda/react/ui-state-store.mjs", path.join(repositoryRoot, "languages", "react", "runtime", "ui-state-store.mjs")],
    ["/__sda/react/ui-operation-executor.mjs", path.join(repositoryRoot, "languages", "react", "runtime", "ui-operation-executor.mjs")],
    ["/__sda/react/ui-collection-projector.mjs", path.join(repositoryRoot, "languages", "react", "runtime", "ui-collection-projector.mjs")],
    ["/__sda/react/authority-backed-application.css", path.join(repositoryRoot, "languages", "react", "runtime", "authority-backed-application.css")],
    ["/__sda/react/react.production.min.js", path.join(repositoryRoot, "languages", "react", "node_modules", "react", "umd", "react.production.min.js")],
    ["/__sda/react/react-dom.production.min.js", path.join(repositoryRoot, "languages", "react", "node_modules", "react-dom", "umd", "react-dom.production.min.js")]
  ]);

  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (request.method === "GET" && url.pathname === "/__sda/api/fixture") {
        const fixtureId = url.searchParams.get("fixtureId");
        const values = Array.isArray(fixtures.fixtures) ? fixtures.fixtures as readonly JsonRecord[] : [];
        const fixture = values.find((candidate) => candidate.fixtureId === fixtureId);
        if (!fixture) return sendJson(response, 404, { error: `Unknown fixture '${String(fixtureId)}'.` });
        return sendJson(response, 200, fixture);
      }
      if (request.method === "POST" && url.pathname === "/__sda/api/execute") {
        const input = await body(request);
        return sendJson(response, 200, await execute(input.input));
      }
      if (request.method === "POST" && url.pathname === "/__sda/api/query") {
        const input = await body(request);
        if (typeof input.queryId !== "string") return sendJson(response, 400, { error: "Query ID is required." });
        const params = input.params && typeof input.params === "object" && !Array.isArray(input.params) ? input.params as JsonRecord : {};
        return sendJson(response, 200, queryModule.runQuery(queryCatalog, input.profile, input.queryId, params));
      }
      if (request.method === "POST" && url.pathname === "/__sda/api/testimony/react") {
        const testimony = await body(request);
        const destination = path.join(projectedRoot, "ui-parity", "react-testimony.json");
        fs.mkdirSync(path.dirname(destination), { recursive: true });
        fs.writeFileSync(destination, `${JSON.stringify(testimony, null, 2)}\n`, "utf8");
        return sendJson(response, 200, { disposition: "RECORDED", destination });
      }
      if (request.method === "POST" && url.pathname === "/__sda/api/wiring/react") {
        const wiring = await body(request);
        const destination = path.join(projectedRoot, "ui-parity", "react-wiring.json");
        fs.mkdirSync(path.dirname(destination), { recursive: true });
        fs.writeFileSync(destination, `${JSON.stringify(wiring, null, 2)}\n`, "utf8");
        return sendJson(response, 200, { disposition: "RECORDED", destination });
      }
      if (request.method === "POST" && url.pathname === "/__sda/api/presentation/react") {
        const presentation = await body(request);
        const destination = path.join(projectedRoot, "ui-parity", "react-presentation-testimony.json");
        fs.mkdirSync(path.dirname(destination), { recursive: true });
        fs.writeFileSync(destination, `${JSON.stringify(presentation, null, 2)}\n`, "utf8");
        return sendJson(response, 200, { disposition: "RECORDED", destination });
      }
      if (request.method === "POST" && url.pathname === "/__sda/api/structure/react") {
        const structure = await body(request);
        const destination = path.join(projectedRoot, "ui-parity", "react-structural-testimony.json");
        fs.mkdirSync(path.dirname(destination), { recursive: true });
        fs.writeFileSync(destination, `${JSON.stringify(structure, null, 2)}\n`, "utf8");
        return sendJson(response, 200, { disposition: "RECORDED", destination });
      }
      if (request.method === "GET" && url.pathname === "/__sda/api/health") {
        return sendJson(response, 200, { status: "READY" });
      }
      const platformFile = platformFiles.get(url.pathname);
      const requested = platformFile ?? safeStatic(reactRoot, url.pathname === "/" ? "/index.generated.html" : url.pathname);
      if (!requested || !fs.existsSync(requested) || fs.statSync(requested).isDirectory()) {
        return sendJson(response, 404, { error: "Not found." });
      }
      response.writeHead(200, { "content-type": contentType(requested), "cache-control": "no-store" });
      fs.createReadStream(requested).pipe(response);
    } catch (error) {
      sendJson(response, 500, { error: error instanceof Error ? error.message : String(error) });
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, "127.0.0.1", () => resolve());
  });
  const address = server.address() as AddressInfo;
  return Object.freeze({
    origin: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
  });
}
