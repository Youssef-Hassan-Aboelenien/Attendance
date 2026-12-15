import type { Context } from "hono";
import { z } from "zod";
import { badRequest } from "./errors";

function issues(err: z.ZodError) {
  return err.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
}

export async function parseBody<S extends z.ZodType>(c: Context, schema: S): Promise<z.infer<S>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw badRequest("INVALID_JSON", "Request body must be valid JSON");
  }
  const r = schema.safeParse(raw);
  if (!r.success) throw badRequest("VALIDATION_ERROR", "Request validation failed", issues(r.error));
  return r.data;
}

export function parseQuery<S extends z.ZodType>(c: Context, schema: S): z.infer<S> {
  const r = schema.safeParse(c.req.query());
  if (!r.success) throw badRequest("VALIDATION_ERROR", "Query validation failed", issues(r.error));
  return r.data;
}

export function parseParam(c: Context, name: string): string {
  const r = z.uuid().safeParse(c.req.param(name));
  if (!r.success) throw badRequest("VALIDATION_ERROR", `Invalid ${name}`);
  return r.data;
}

export const pageQuery = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(100).optional(),
});

export function likePattern(search: string | undefined): string {
  const s = (search ?? "").replace(/[\\%_]/g, (m) => `\\${m}`);
  return `%${s}%`;
}
