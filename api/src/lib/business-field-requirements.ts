import { fieldRequirementDefinitions } from '@ruiding/shared';
import { AppError } from './errors';
import {
  businessParameterGuardStatement,
  readBusinessParameters,
} from '../modules/system/business-parameters.service';

function camelField(row: Record<string, unknown>, field: string): unknown {
  if (Object.hasOwn(row, field)) return row[field];
  return row[field.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)];
}

function present(value: unknown): boolean {
  return (
    value !== null && value !== undefined && (typeof value !== 'string' || value.trim() !== '')
  );
}

/** Only the fixed action/field catalog is configurable; hard domain requirements stay in place. */
export async function prepareBusinessFields(
  db: D1Database,
  action: string,
  input: object,
  current?: object,
) {
  const patch = input as Record<string, unknown>;
  const stored = (current ?? {}) as Record<string, unknown>;
  const definitions = fieldRequirementDefinitions.filter(
    (definition) =>
      definition.action === action &&
      (!current || definition.fields.some((field) => Object.hasOwn(patch, field))),
  );
  // Even an optional rule is guarded: tightening it during this write must reject the stale action.
  const snapshot = await readBusinessParameters(db);
  const warnings: string[] = [];
  const errors: Record<string, string> = {};
  for (const definition of definitions) {
    const mode = snapshot.values[definition.key];
    if (mode === 'optional') continue;
    const populated = definition.fields.some((field) =>
      present(Object.hasOwn(patch, field) ? patch[field] : camelField(stored, field)),
    );
    if (populated) continue;
    const message = `请补充${definition.label}`;
    if (mode === 'required') errors[definition.fields[0]!] = message;
    else if (mode === 'warning') warnings.push(message);
    else throw new AppError('INTERNAL_ERROR', '字段要求配置无效，请联系管理员');
  }
  if (Object.keys(errors).length > 0)
    throw new AppError('VALIDATION_ERROR', Object.values(errors).join('；'), errors);
  return {
    warnings,
    guard: businessParameterGuardStatement(
      db,
      snapshot,
      definitions.map((definition) => definition.key),
    ),
  };
}
