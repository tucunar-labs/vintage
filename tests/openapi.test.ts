import { describe, expect, it } from "vitest";
import { GET } from "@/app/api/openapi.json/route";
import { buildOpenApiSpec, type OpenApiDocument } from "@/lib/openapi";

function resolvePointer(root: unknown, pointer: string): unknown {
  if (!pointer.startsWith("#/")) {
    throw new Error(`Unsupported $ref pointer: ${pointer}`);
  }
  const parts = pointer
    .slice(2)
    .split("/")
    .map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~"));
  let current: unknown = root;
  for (const part of parts) {
    if (
      current === null ||
      typeof current !== "object" ||
      !(part in (current as Record<string, unknown>))
    ) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function collectRefs(node: unknown, refs: string[] = []): string[] {
  if (Array.isArray(node)) {
    for (const item of node) collectRefs(item, refs);
  } else if (node && typeof node === "object") {
    for (const [key, value] of Object.entries(node)) {
      if (key === "$ref" && typeof value === "string") {
        refs.push(value);
      } else {
        collectRefs(value, refs);
      }
    }
  }
  return refs;
}

function hasOpenApi30Nullable(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(hasOpenApi30Nullable);
  if (node && typeof node === "object") {
    for (const [key, value] of Object.entries(node)) {
      if (key === "nullable" && value === true) return true;
      if (hasOpenApi30Nullable(value)) return true;
    }
  }
  return false;
}

describe("buildOpenApiSpec", () => {
  const spec = buildOpenApiSpec("https://vintage.example.test///");

  it("produces a valid OpenAPI 3.1.0 document skeleton", () => {
    expect(spec.openapi).toBe("3.1.0");
    expect(spec.info.title).toBe("Vintage API");
    expect(spec.info.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(spec.info.license.name).toBe("MIT");
    expect(spec.servers).toEqual([
      { url: "https://vintage.example.test", description: "Vintage API server" },
    ]);
    // Round-trips cleanly as JSON
    expect(JSON.parse(JSON.stringify(spec))).toEqual(spec);
  });

  it("documents all required REST and MCP endpoints", () => {
    const requiredPaths = [
      "/api/openapi.json",
      "/api/health",
      "/api/v1/series",
      "/api/v1/series/{id}",
      "/api/v1/series/{id}/observations",
      "/api/v1/series/{id}/vintages",
      "/api/v1/series/{id}/revisions",
      "/api/v1/series/{id}/export",
      "/api/v1/compare",
      "/api/mcp",
    ];
    for (const path of requiredPaths) {
      expect(spec.paths[path], `missing path ${path}`).toBeDefined();
    }
    expect(spec.paths["/api/mcp"]).toHaveProperty("post");
    expect(spec.paths["/api/mcp"]).toHaveProperty("get");
    expect(spec.paths["/api/mcp"]).toHaveProperty("delete");
    expect(spec.paths["/api/v1/series/{id}/revisions"]).toHaveProperty("get");
    expect(spec.paths["/api/v1/series/{id}/export"]).toHaveProperty("get");
    expect(spec.paths["/api/v1/compare"]).toHaveProperty("get");

    const listSeriesOp = spec.paths["/api/v1/series"].get as {
      parameters?: Array<{ name: string; in: string }>;
      responses?: Record<string, unknown>;
    };
    const paramNames = (listSeriesOp.parameters ?? []).map((p) => p.name);
    expect(paramNames).toEqual(expect.arrayContaining(["source", "frequency", "q"]));
    expect(listSeriesOp.responses).toHaveProperty("400");
  });

  it("resolves every internal $ref pointer", () => {
    const refs = collectRefs(spec);
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) {
      expect(
        resolvePointer(spec, ref),
        `unresolved $ref: ${ref}`,
      ).toBeDefined();
    }
  });

  it("uses OpenAPI 3.1 nullable type arrays instead of 3.0 nullable: true", () => {
    expect(hasOpenApi30Nullable(spec)).toBe(false);
    const obsSchema = spec.components.schemas.Observation as {
      properties: Record<string, { type: unknown }>;
    };
    expect(obsSchema.properties.source_url.type).toEqual(["string", "null"]);
  });

  it("declares unique operationIds and matching path parameters", () => {
    const operationIds = new Set<string>();
    const validMethods = new Set([
      "get",
      "post",
      "put",
      "patch",
      "delete",
      "head",
      "options",
    ]);

    for (const [pathTemplate, pathItem] of Object.entries(spec.paths)) {
      const templateParams = [...pathTemplate.matchAll(/\{([^}]+)\}/g)].map(
        (m) => m[1],
      );

      for (const [method, operation] of Object.entries(pathItem)) {
        expect(validMethods.has(method)).toBe(true);
        const op = operation as {
          operationId?: string;
          parameters?: Array<Record<string, unknown>>;
          responses?: Record<string, unknown>;
        };
        expect(op.operationId).toBeTruthy();
        expect(operationIds.has(op.operationId!)).toBe(false);
        operationIds.add(op.operationId!);
        expect(op.responses && Object.keys(op.responses).length).toBeGreaterThan(
          0,
        );

        const resolvedParams = (op.parameters ?? []).map((param) =>
          typeof param.$ref === "string"
            ? (resolvePointer(spec, param.$ref) as Record<string, unknown>)
            : param,
        );

        for (const name of templateParams) {
          const match = resolvedParams.find(
            (p) => p.in === "path" && p.name === name && p.required === true,
          );
          expect(
            match,
            `${method.toUpperCase()} ${pathTemplate} missing required path param '${name}'`,
          ).toBeDefined();
        }
      }
    }
  });
});

describe("GET /api/openapi.json", () => {
  it("returns OpenAPI 3.1 JSON with CORS headers and request origin", async () => {
    const response = await GET(
      new Request("https://data.tucunar.cl/api/openapi.json"),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");

    const body = (await response.json()) as OpenApiDocument;
    expect(body.openapi).toBe("3.1.0");
    expect(body.servers[0]?.url).toBe("https://data.tucunar.cl");
    expect(body.paths["/api/v1/series/{id}/revisions"]).toBeDefined();
    expect(body.paths["/api/v1/series/{id}/export"]).toBeDefined();
    expect(body.paths["/api/v1/compare"]).toBeDefined();
  });
});
