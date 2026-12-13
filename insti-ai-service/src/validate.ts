import { HttpError } from "./types.ts";

export type FieldSpec =
  | { type: "uuid"; optional?: boolean }
  | { type: "date"; optional?: boolean }
  | { type: "int"; min: number; max: number; optional?: boolean }
  | { type: "string"; maxLen: number; minLen?: number; optional?: boolean }
  | { type: "enum"; values: readonly string[]; optional?: boolean };
export type ArgSpec = Record<string, FieldSpec>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const bad = (m: string) => new HttpError(400, "invalid_arguments", m);

/** Strict parser: unknown keys are rejected (so an agent can never smuggle institution_id / user_id). */
export function parseArgs(spec: ArgSpec, input: unknown): Record<string, unknown> {
  if (input === null || typeof input !== "object" || Array.isArray(input)) throw bad("arguments must be an object");
  const obj = input as Record<string, unknown>;
  for (const k of Object.keys(obj)) if (!(k in spec)) throw bad(`unknown argument: ${k}`);
  const out: Record<string, unknown> = {};
  for (const [k, f] of Object.entries(spec)) {
    const v = obj[k];
    if (v === undefined || v === null) {
      if (!f.optional) throw bad(`missing argument: ${k}`);
      continue;
    }
    switch (f.type) {
      case "uuid":
        if (typeof v !== "string" || !UUID.test(v)) throw bad(`${k} must be a uuid`);
        break;
      case "date":
        if (typeof v !== "string" || !DATE.test(v) || Number.isNaN(Date.parse(v))) throw bad(`${k} must be YYYY-MM-DD`);
        break;
      case "int":
        if (!Number.isInteger(v) || (v as number) < f.min || (v as number) > f.max) throw bad(`${k} out of range`);
        break;
      case "enum":
        if (typeof v !== "string" || !f.values.includes(v)) throw bad(`${k} must be one of: ${f.values.join(", ")}`);
        break;
      case "string":
        if (typeof v !== "string" || v.length > f.maxLen || v.length < (f.minLen ?? 0)) throw bad(`${k} invalid length`);
        break;
    }
    out[k] = v;
  }
  return out;
}

export function toJsonSchema(spec: ArgSpec): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const [k, f] of Object.entries(spec)) {
    if (f.type === "uuid") properties[k] = { type: "string", format: "uuid" };
    else if (f.type === "date") properties[k] = { type: "string", format: "date" };
    else if (f.type === "enum") properties[k] = { type: "string", enum: [...f.values] };
    else if (f.type === "int") properties[k] = { type: "integer", minimum: f.min, maximum: f.max };
    else properties[k] = { type: "string", maxLength: f.maxLen };
    if (!f.optional) required.push(k);
  }
  return { type: "object", properties, required, additionalProperties: false };
}
