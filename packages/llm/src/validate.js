/**
 * Lightweight JSON Schema validation: required fields, types (including
 * nullable type arrays), enums, string minLength, array min/maxItems and
 * item schemas, nested object properties. Unknown keywords are ignored.
 * Returns a list of human-readable errors; empty means valid.
 */
export function validateAgainstSchema(value, schema, path = '$') {
  const errors = [];
  if (!schema || typeof schema !== 'object') return errors;

  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    errors.push(`${path}: 值 ${JSON.stringify(value)} 不在枚举 ${JSON.stringify(schema.enum)} 内`);
    return errors;
  }

  const types = schema.type ? [].concat(schema.type) : null;
  if (types && !types.some((t) => matchesType(value, t))) {
    errors.push(`${path}: 期望类型 ${types.join('|')}，实际 ${describe(value)}`);
    return errors;
  }
  if (value === null || value === undefined) return errors;

  if (typeof value === 'string' && schema.minLength != null && value.length < schema.minLength) {
    errors.push(`${path}: 字符串长度 ${value.length} 小于 minLength ${schema.minLength}`);
  }

  if (Array.isArray(value)) {
    if (schema.minItems != null && value.length < schema.minItems) {
      errors.push(`${path}: 数组长度 ${value.length} 小于 minItems ${schema.minItems}`);
    }
    if (schema.maxItems != null && value.length > schema.maxItems) {
      errors.push(`${path}: 数组长度 ${value.length} 大于 maxItems ${schema.maxItems}`);
    }
    if (schema.items) {
      value.forEach((item, i) => errors.push(...validateAgainstSchema(item, schema.items, `${path}[${i}]`)));
    }
  }

  if (typeof value === 'object' && !Array.isArray(value)) {
    for (const field of schema.required ?? []) {
      if (!(field in value) || value[field] === undefined) {
        errors.push(`${path}.${field}: 必填字段缺失`);
      }
    }
    for (const [field, sub] of Object.entries(schema.properties ?? {})) {
      if (field in value && value[field] !== undefined) {
        errors.push(...validateAgainstSchema(value[field], sub, `${path}.${field}`));
      }
    }
  }

  return errors;
}

function matchesType(value, type) {
  switch (type) {
    case 'object': return typeof value === 'object' && value !== null && !Array.isArray(value);
    case 'array': return Array.isArray(value);
    case 'string': return typeof value === 'string';
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'integer': return Number.isInteger(value);
    case 'boolean': return typeof value === 'boolean';
    case 'null': return value === null;
    default: return true;
  }
}

function describe(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}
