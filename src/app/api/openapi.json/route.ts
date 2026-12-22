import { CORS_HEADERS } from "@/lib/http";
import { buildOpenApiSpec } from "@/lib/openapi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const origin = new URL(request.url).origin;
  const spec = buildOpenApiSpec(origin);
  return new Response(JSON.stringify(spec, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=300",
      vary: "origin, host",
      ...CORS_HEADERS,
    },
  });
}

export { optionsResponse as OPTIONS } from "@/lib/http";
