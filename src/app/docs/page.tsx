import type { Metadata } from "next";
import { headers } from "next/headers";
import CopyCodeBlock from "@/components/CopyCodeBlock";
import ThemeToggle from "@/components/ThemeToggle";
import { LIMITS } from "@/lib/limits";
import { buildOpenApiSpec, type OpenApiDocument } from "@/lib/openapi";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "API & MCP Docs · vintage",
  description:
    "Referencia interactiva generada desde la especificación OpenAPI 3.1 de Vintage: endpoints REST, parámetros, esquemas, ejemplos curl, CLI y MCP.",
};

const REPO_URL = "https://github.com/alonsoburon/vintage";

const MCP_TOOLS = [
  { name: "list_series", desc: "Lista todas las series archivadas y su cobertura." },
  { name: "search_series", desc: "Busca series por id, nombre o fuente." },
  { name: "get_series", desc: "Metadatos y conteo de vintages de una serie." },
  { name: "get_observations", desc: "Observaciones point-in-time con as_of." },
  { name: "get_vintages", desc: "Fechas de publicación archivadas de una serie." },
  { name: "compare_vintages", desc: "Diff de revisiones entre dos fechas as_of." },
  { name: "get_revisions", desc: "Matriz de revisiones (revision triangle)." },
  { name: "compare_series", desc: "Alinea y compara 2 a 5 series point-in-time." },
];

const HTTP_METHODS = ["get", "post", "put", "patch", "delete"] as const;

type SchemaObj = Record<string, unknown>;
type ParamObj = {
  name?: string;
  in?: string;
  required?: boolean;
  description?: string;
  schema?: SchemaObj;
  $ref?: string;
};
type MediaTypeObj = {
  schema?: SchemaObj;
};
type HeaderObj = {
  description?: string;
  schema?: SchemaObj;
};
type ResponseObj = {
  description?: string;
  headers?: Record<string, HeaderObj>;
  content?: Record<string, MediaTypeObj>;
  $ref?: string;
};
type OperationObj = {
  tags?: string[];
  operationId?: string;
  summary?: string;
  description?: string;
  parameters?: ParamObj[];
  requestBody?: {
    required?: boolean;
    content?: Record<string, MediaTypeObj>;
  };
  responses?: Record<string, ResponseObj>;
};

async function getOrigin(): Promise<string> {
  const requestHeaders = await headers();
  const host =
    requestHeaders.get("x-forwarded-host") ??
    requestHeaders.get("host") ??
    "localhost:3000";
  const proto =
    requestHeaders.get("x-forwarded-proto") ??
    (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

function resolveRef(spec: OpenApiDocument, ref: string): unknown {
  if (!ref.startsWith("#/")) return undefined;
  const parts = ref
    .slice(2)
    .split("/")
    .map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));
  let current: unknown = spec;
  for (const part of parts) {
    if (!current || typeof current !== "object" || !(part in current)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function refName(ref: string): string {
  const parts = ref.split("/");
  return parts[parts.length - 1] ?? ref;
}

function resolveParam(spec: OpenApiDocument, raw: ParamObj): ParamObj {
  if (typeof raw.$ref === "string") {
    const resolved = resolveRef(spec, raw.$ref);
    if (resolved && typeof resolved === "object") return resolved as ParamObj;
  }
  return raw;
}

function resolveResponse(spec: OpenApiDocument, raw: ResponseObj): ResponseObj {
  if (typeof raw.$ref === "string") {
    const resolved = resolveRef(spec, raw.$ref);
    if (resolved && typeof resolved === "object") return resolved as ResponseObj;
  }
  return raw;
}

function formatSchemaType(schema: SchemaObj | undefined): {
  label: string;
  refTarget?: string;
} {
  if (!schema) return { label: "any" };
  if (typeof schema.$ref === "string") {
    const name = refName(schema.$ref);
    return { label: name, refTarget: `#schema-${name}` };
  }
  if ("const" in schema) {
    return { label: JSON.stringify(schema.const) };
  }
  if (Array.isArray(schema.enum)) {
    const base = typeof schema.type === "string" ? `${schema.type}: ` : "";
    return { label: `${base}${schema.enum.map((v) => JSON.stringify(v)).join(" | ")}` };
  }
  if (schema.type === "array" && schema.items && typeof schema.items === "object") {
    const inner = formatSchemaType(schema.items as SchemaObj);
    return {
      label: `array<${inner.label}>`,
      refTarget: inner.refTarget,
    };
  }
  if (Array.isArray(schema.type)) {
    const base = schema.type.join(" | ");
    return {
      label: typeof schema.format === "string" ? `${base} (${schema.format})` : base,
    };
  }
  if (typeof schema.type === "string") {
    return {
      label:
        typeof schema.format === "string"
          ? `${schema.type} (${schema.format})`
          : schema.type,
    };
  }
  return { label: "any" };
}

function formatConstraints(schema: SchemaObj | undefined): string[] {
  if (!schema) return [];
  const notes: string[] = [];
  if (schema.default !== undefined) {
    notes.push(`default: ${JSON.stringify(schema.default)}`);
  }
  if (schema.minimum !== undefined) {
    notes.push(`min: ${String(schema.minimum)}`);
  }
  if (schema.maximum !== undefined) {
    notes.push(`max: ${String(schema.maximum)}`);
  }
  if (schema.minLength !== undefined) {
    notes.push(`minLength: ${String(schema.minLength)}`);
  }
  return notes;
}

function buildEndpointCurl(
  origin: string,
  method: string,
  pathTemplate: string,
): string {
  const samplePath = pathTemplate.replaceAll("{id}", "ipc");
  if (method === "post" && pathTemplate === "/api/mcp") {
    return `curl -X POST "${origin}/api/mcp" \\
  -H "Content-Type: application/json" \\
  -H "Accept: application/json, text/event-stream" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`;
  }
  if (method === "delete" && pathTemplate === "/api/mcp") {
    return `curl -X DELETE "${origin}/api/mcp"`;
  }
  if (method === "get" && pathTemplate === "/api/mcp") {
    return `curl -N -H "Accept: text/event-stream" "${origin}/api/mcp"`;
  }
  if (pathTemplate === "/api/v1/series") {
    return `curl "${origin}/api/v1/series?q=ipc"`;
  }
  if (pathTemplate === "/api/v1/series/{id}/observations") {
    return `curl "${origin}/api/v1/series/imacec/observations?as_of=2025-06-30"`;
  }
  if (pathTemplate === "/api/v1/series/{id}/revisions") {
    return `curl "${origin}/api/v1/series/pib/revisions?from=2024-01-01"`;
  }
  if (pathTemplate === "/api/v1/series/{id}/export") {
    return `curl -OJ "${origin}/api/v1/series/ipc/export?format=csv&as_of=2024-02-20"`;
  }
  if (pathTemplate === "/api/v1/compare") {
    return `curl "${origin}/api/v1/compare?series=ipc,imacec&as_of=2025-06-30&normalize=index100"`;
  }
  return `curl "${origin}${samplePath}"`;
}

function SchemaTypeBadge({ schema }: { schema: SchemaObj | undefined }) {
  const { label, refTarget } = formatSchemaType(schema);
  if (refTarget) {
    return (
      <a className="inline-code schema-ref" href={refTarget}>
        {label}
      </a>
    );
  }
  return <code className="inline-code">{label}</code>;
}

export default async function DocsPage() {
  const origin = await getOrigin();
  const spec = buildOpenApiSpec(origin);

  const operationsByTag = new Map<
    string,
    Array<{ method: string; path: string; operation: OperationObj }>
  >();

  for (const tag of spec.tags) {
    operationsByTag.set(tag.name, []);
  }

  for (const [pathTemplate, pathItem] of Object.entries(spec.paths)) {
    for (const method of HTTP_METHODS) {
      const op = pathItem[method] as OperationObj | undefined;
      if (!op) continue;
      const tag = op.tags?.[0] ?? "other";
      const list = operationsByTag.get(tag) ?? [];
      list.push({ method, path: pathTemplate, operation: op });
      operationsByTag.set(tag, list);
    }
  }

  const schemaEntries = Object.entries(spec.components.schemas) as Array<
    [string, SchemaObj]
  >;

  const curlQuickstart = `# Catálogo de series
curl "${origin}/api/v1/series"

# Observaciones point-in-time (as_of)
curl "${origin}/api/v1/series/imacec/observations?as_of=2025-06-30"

# Matriz de revisiones (revision triangle)
curl "${origin}/api/v1/series/pib/revisions?from=2024-01-01"

# Exportación masiva CSV con metadatos en headers
curl -OJ "${origin}/api/v1/series/ipc/export?format=csv&as_of=2024-02-20"`;

  const cliQuickstart = `# Listar o buscar series
npx vintage list
npx vintage search ipc

# Consultar valores como se conocían en una fecha
npx vintage obs imacec --as-of 2025-06-30
npx vintage obs usd_clp --from 2025-01-01 --format csv

# Vintages, comparación, revisiones y exportación
npx vintage vintages ipc
npx vintage compare ipc --as-of 2024-02-20
npx vintage compare-series ipc imacec --as-of 2025-06-30 --normalize index100 --format table
npx vintage revisions pib --from 2024-01-01 --format table
npx vintage export ipc --format csv --as-of 2024-02-20`;

  const mcpConfig = JSON.stringify(
    {
      mcpServers: {
        vintage: {
          url: `${origin}/api/mcp`,
        },
      },
    },
    null,
    2,
  );

  const totalEndpoints = Array.from(operationsByTag.values()).reduce(
    (sum, items) => sum + items.length,
    0,
  );

  return (
    <div className="wrap">
      <header className="topbar">
        <a className="wordmark" href="/">
          vintage
          <span>point-in-time · Chile</span>
        </a>
        <nav aria-label="Navegación principal">
          <a href="/">Explorador</a>
          <a href="/docs" aria-current="page">
            Docs
          </a>
          <a href={REPO_URL}>GitHub</a>
          <a href={`${origin}/api`}>API</a>
          <a href={`${origin}/api/mcp`}>MCP</a>
          <ThemeToggle />
        </nav>
      </header>

      <header className="hero">
        <h1>Documentación de API &amp; MCP</h1>
        <p>{spec.info.description}</p>
        <p className="meta">
          OpenAPI {spec.openapi} · v{spec.info.version} · {totalEndpoints}{" "}
          operaciones · {schemaEntries.length} esquemas ·{" "}
          <a href={`${origin}/api/openapi.json`}>/api/openapi.json</a>
        </p>
        <div className="docs-nav" aria-label="Secciones de documentación">
          <a className="chip-btn" href="#ejemplos">
            Ejemplos
          </a>
          {spec.tags.map((tag) => (
            <a className="chip-btn" key={tag.name} href={`#tag-${tag.name}`}>
              {tag.name}
            </a>
          ))}
          <a className="chip-btn" href="#schemas">
            Esquemas ({schemaEntries.length})
          </a>
        </div>
      </header>

      <section className="panel" id="ejemplos">
        <h2>Inicio rápido</h2>
        <p className="hint">
          Base activa: <code className="inline-code">{origin}</code>. Sin
          claves ni registro. Límites: {LIMITS.burstPerMinute} req/min por IP,{" "}
          {LIMITS.dailyPerIp.toLocaleString("es-CL")} req/día por IP y{" "}
          {LIMITS.dailyGlobal.toLocaleString("es-CL")} req/día globales. Las
          rutas heredadas bajo <code className="inline-code">/api/series</code>{" "}
          siguen activas junto a{" "}
          <code className="inline-code">/api/v1/series</code>.
        </p>

        <div className="docs-examples">
          <div>
            <h3>curl</h3>
            <CopyCodeBlock code={curlQuickstart} label="ejemplos de curl" />
          </div>
          <div>
            <h3>CLI (npx vintage)</h3>
            <CopyCodeBlock
              code={cliQuickstart}
              label="ejemplos de CLI vintage"
            />
          </div>
          <div>
            <h3>MCP (Claude / Cursor / agentes)</h3>
            <CopyCodeBlock code={mcpConfig} label="configuración MCP" />
            <ul className="hint docs-tool-list">
              {MCP_TOOLS.map((tool) => (
                <li key={tool.name}>
                  <code className="inline-code">{tool.name}</code> — {tool.desc}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {spec.tags.map((tag) => {
        const ops = operationsByTag.get(tag.name) ?? [];
        if (ops.length === 0) return null;

        return (
          <section
            className="docs-tag-section"
            id={`tag-${tag.name}`}
            key={tag.name}
          >
            <div className="docs-tag-head">
              <h2>{tag.name}</h2>
              <p className="hint">{tag.description}</p>
            </div>

            {ops.map(({ method, path, operation }) => {
              const params = (operation.parameters ?? []).map((p) =>
                resolveParam(spec, p),
              );
              const responses = Object.entries(operation.responses ?? {}).map(
                ([status, res]) => [status, resolveResponse(spec, res)] as const,
              );
              const reqBodyEntries = Object.entries(
                operation.requestBody?.content ?? {},
              );
              const opId = operation.operationId ?? `${method}-${path}`;
              const curlExample = buildEndpointCurl(origin, method, path);

              return (
                <article
                  className="panel endpoint-card"
                  id={`op-${opId}`}
                  key={opId}
                >
                  <div className="endpoint-head">
                    <div className="endpoint-sig">
                      <span className={`method-badge method-${method}`}>
                        {method.toUpperCase()}
                      </span>
                      <code className="endpoint-path">{path}</code>
                    </div>
                    {operation.operationId ? (
                      <code className="endpoint-id">{operation.operationId}</code>
                    ) : null}
                  </div>

                  {operation.summary ? (
                    <h3 className="endpoint-summary">{operation.summary}</h3>
                  ) : null}
                  {operation.description ? (
                    <p className="hint">{operation.description}</p>
                  ) : null}

                  {params.length > 0 ? (
                    <div className="endpoint-block">
                      <h4>Parámetros</h4>
                      <div
                        className="table-wrap"
                        tabIndex={0}
                        role="region"
                        aria-label={`Parámetros de ${method.toUpperCase()} ${path}`}
                      >
                        <table className="revision-table docs-table">
                          <thead>
                            <tr>
                              <th scope="col">Nombre</th>
                              <th scope="col">En</th>
                              <th scope="col">Tipo</th>
                              <th scope="col">Descripción</th>
                            </tr>
                          </thead>
                          <tbody>
                            {params.map((param, idx) => {
                              const constraints = formatConstraints(param.schema);
                              return (
                                <tr key={`${param.name ?? idx}-${param.in ?? ""}`}>
                                  <td>
                                    <code className="inline-code">
                                      {param.name}
                                    </code>
                                    {param.required ? (
                                      <span className="param-req">req</span>
                                    ) : null}
                                  </td>
                                  <td>{param.in}</td>
                                  <td>
                                    <SchemaTypeBadge schema={param.schema} />
                                  </td>
                                  <td className="docs-desc-cell">
                                    <span>{param.description}</span>
                                    {constraints.length > 0 ? (
                                      <span className="docs-constraints">
                                        {constraints.join(" · ")}
                                      </span>
                                    ) : null}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : null}

                  {reqBodyEntries.length > 0 ? (
                    <div className="endpoint-block">
                      <h4>
                        Cuerpo de solicitud
                        {operation.requestBody?.required ? (
                          <span className="param-req">req</span>
                        ) : null}
                      </h4>
                      <ul className="docs-media-list">
                        {reqBodyEntries.map(([mediaType, media]) => (
                          <li key={mediaType}>
                            <code className="inline-code">{mediaType}</code>{" "}
                            <SchemaTypeBadge schema={media.schema} />
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}

                  <div className="endpoint-block">
                    <h4>Respuestas</h4>
                    <div
                      className="table-wrap"
                      tabIndex={0}
                      role="region"
                      aria-label={`Respuestas de ${method.toUpperCase()} ${path}`}
                    >
                      <table className="revision-table docs-table">
                        <thead>
                          <tr>
                            <th scope="col">HTTP</th>
                            <th scope="col">Descripción</th>
                            <th scope="col">Contenido / Esquema</th>
                          </tr>
                        </thead>
                        <tbody>
                          {responses.map(([status, response]) => {
                            const contentEntries = Object.entries(
                              response.content ?? {},
                            );
                            const headerEntries = Object.entries(
                              response.headers ?? {},
                            );
                            const statusClass = status.startsWith("2")
                              ? "status-2xx"
                              : status.startsWith("4")
                                ? "status-4xx"
                                : "status-5xx";

                            return (
                              <tr key={status}>
                                <td>
                                  <span className={`status-code ${statusClass}`}>
                                    {status}
                                  </span>
                                </td>
                                <td className="docs-desc-cell">
                                  <span>{response.description}</span>
                                  {headerEntries.length > 0 ? (
                                    <span className="docs-constraints">
                                      Headers:{" "}
                                      {headerEntries
                                        .map(([name]) => name)
                                        .join(", ")}
                                    </span>
                                  ) : null}
                                </td>
                                <td className="docs-desc-cell">
                                  {contentEntries.length > 0 ? (
                                    <div className="docs-schema-stack">
                                      {contentEntries.map(([mediaType, media]) => (
                                        <span key={mediaType}>
                                          <code className="inline-code">
                                            {mediaType}
                                          </code>{" "}
                                          <SchemaTypeBadge
                                            schema={media.schema}
                                          />
                                        </span>
                                      ))}
                                    </div>
                                  ) : (
                                    <span className="sub">—</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="endpoint-block">
                    <h4>Ejemplo curl</h4>
                    <CopyCodeBlock
                      code={curlExample}
                      label={`curl para ${method.toUpperCase()} ${path}`}
                    />
                  </div>
                </article>
              );
            })}
          </section>
        );
      })}

      <section className="panel" id="schemas">
        <h2>Esquemas de respuesta</h2>
        <p className="hint">
          Definiciones extraídas directamente de{" "}
          <code className="inline-code">components.schemas</code> en{" "}
          <a href={`${origin}/api/openapi.json`}>buildOpenApiSpec()</a>.
        </p>

        <div className="schema-list">
          {schemaEntries.map(([name, schema]) => {
            const props = Object.entries(
              (schema.properties as Record<string, SchemaObj> | undefined) ?? {},
            );
            const required = new Set(
              Array.isArray(schema.required)
                ? (schema.required as string[])
                : [],
            );
            const isEnum = Array.isArray(schema.enum);

            return (
              <details
                className="schema-details"
                id={`schema-${name}`}
                key={name}
              >
                <summary>
                  <code className="schema-name">{name}</code>
                  <span className="schema-meta">
                    {isEnum
                      ? `enum · ${(schema.enum as unknown[]).length} valores`
                      : props.length > 0
                        ? `object · ${props.length} campos`
                        : String(schema.type ?? "schema")}
                  </span>
                </summary>
                <div className="schema-body">
                  {props.length > 0 ? (
                    <div
                      className="table-wrap"
                      tabIndex={0}
                      role="region"
                      aria-label={`Propiedades del esquema ${name}`}
                    >
                      <table className="revision-table docs-table">
                        <thead>
                          <tr>
                            <th scope="col">Campo</th>
                            <th scope="col">Tipo</th>
                            <th scope="col">Restricciones</th>
                          </tr>
                        </thead>
                        <tbody>
                          {props.map(([propName, propSchema]) => {
                            const constraints = formatConstraints(propSchema);
                            return (
                              <tr key={propName}>
                                <td>
                                  <code className="inline-code">{propName}</code>
                                  {required.has(propName) ? (
                                    <span className="param-req">req</span>
                                  ) : null}
                                </td>
                                <td>
                                  <SchemaTypeBadge schema={propSchema} />
                                </td>
                                <td className="docs-desc-cell">
                                  {constraints.length > 0 ? (
                                    <span className="docs-constraints">
                                      {constraints.join(" · ")}
                                    </span>
                                  ) : (
                                    <span className="sub">—</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : isEnum ? (
                    <p className="hint">
                      Valores permitidos:{" "}
                      {(schema.enum as unknown[]).map((value, idx) => (
                        <span key={String(value)}>
                          {idx > 0 ? ", " : null}
                          <code className="inline-code">
                            {JSON.stringify(value)}
                          </code>
                        </span>
                      ))}
                    </p>
                  ) : (
                    <pre>
                      <code>{JSON.stringify(schema, null, 2)}</code>
                    </pre>
                  )}
                </div>
              </details>
            );
          })}
        </div>
      </section>

      <footer>
        <p>
          Especificación generada en tiempo de ejecución desde{" "}
          <code className="inline-code">src/lib/openapi.ts</code> ·{" "}
          <a href={`${origin}/api/openapi.json`}>OpenAPI 3.1 JSON</a> ·{" "}
          <a href="/">Volver al explorador</a> ·{" "}
          <a href={REPO_URL}>GitHub</a>.
        </p>
      </footer>
    </div>
  );
}
