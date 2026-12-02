import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020, type ErrorObject, type ValidateFunction } from 'ajv/dist/2020.js';

/*
 * The album-artwork editor's composition JSON Schemas, vendored one file per
 * version in `schemas/` by `scripts/pull-composition-schema.ts`. Finalize
 * validates every uploaded scene here; a version without a copy is refused.
 * Compiled once per version, with the options the editor's agreement test
 * uses (strict, except `strictTuples` and with union types allowed), so both
 * sides give the same verdict.
 */

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'schemas');

// allErrors so a layer's error can be taken from the branch matching its `type` (see firstProblem).
const ajv = new Ajv2020({ strict: true, strictTuples: false, allowUnionTypes: true, allErrors: true });

const files = new Map(
  readdirSync(DIR)
    .map((name) => /^v(\d+)\.json$/.exec(name))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => [Number(m[1]), path.join(DIR, m[0])] as const),
);
const compiled = new Map<number, ValidateFunction>();

export const SUPPORTED_VERSIONS = [...files.keys()].sort((a, b) => a - b);

function validatorFor(version: number): ValidateFunction | null {
  const file = files.get(version);
  if (!file) return null;
  let validate = compiled.get(version);
  if (!validate) {
    validate = ajv.compile(JSON.parse(readFileSync(file, 'utf8')));
    compiled.set(version, validate);
  }
  return validate;
}

const branchOf = (schemaPath: string) => /^(.*\/oneOf\/\d+)\//.exec(schemaPath)?.[1] ?? null;

/**
 * Layers are a `oneOf` over object types, so Ajv reports every branch's
 * complaints. Skip the branches whose `type` didn't match, and the `oneOf`
 * summary itself, so the message is about the layer's actual type.
 */
function firstProblem(errors: ErrorObject[]): string {
  const typeErrors = errors.filter((e) => e.keyword === 'const' && e.instancePath.endsWith('/type'));
  const wrongType = new Set(typeErrors.map((e) => branchOf(e.schemaPath)));
  const error = errors.find((e) => e.keyword !== 'oneOf' && !wrongType.has(branchOf(e.schemaPath)));
  if (error) return `${error.instancePath || '/'} ${error.message ?? 'is invalid'}`;
  // Every branch refused the type: it's none of the known object types.
  if (typeErrors.length) return `${typeErrors[0].instancePath.replace(/\/type$/, '')} has an unknown layer type`;
  return `${errors[0]?.instancePath || '/'} ${errors[0]?.message ?? 'is invalid'}`;
}

export interface CheckedComposition {
  schemaVersion: number;
  name: string;
  summary: Record<string, unknown>;
}

/** The first problem with `document` as one line, or the fields finalize records. */
export function checkComposition(document: unknown): { ok: true; value: CheckedComposition } | { ok: false; problem: string } {
  if (typeof document !== 'object' || document === null || Array.isArray(document)) {
    return { ok: false, problem: 'The scene isn’t a composition document.' };
  }
  const version = (document as { schemaVersion?: unknown }).schemaVersion;
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    return { ok: false, problem: 'The scene has no schemaVersion.' };
  }
  const validate = validatorFor(version);
  if (!validate) {
    return { ok: false, problem: `Composition schema version ${version} is not supported (supported: ${SUPPORTED_VERSIONS.join(', ')}).` };
  }
  if (!validate(document)) {
    return { ok: false, problem: `The scene is not a valid composition: ${firstProblem(validate.errors ?? [])}.` };
  }
  const { name, summary } = document as { name: string; summary: Record<string, unknown> };
  return { ok: true, value: { schemaVersion: version, name: name.trim(), summary } };
}
