import type { MatcherKind } from './types.js';

/** Layered variable scope: `run` > `conversation` > `contact` > `event` > `input`. */
export interface EvalScope {
  run: Record<string, unknown>;
  conversation: Record<string, unknown>;
  contact: Record<string, unknown>;
  event: Record<string, unknown>;
  input?: { text: string; choiceKey?: string; choiceLabel?: string };
}

/** Read a dot-separated path from a nested object safely (blocks prototype keys). */
export const readPath = (root: unknown, segments: readonly string[]): unknown => {
  let cur: unknown = root;
  for (const seg of segments) {
    if (seg === '__proto__' || seg === 'constructor' || seg === 'prototype') return undefined;
    if (typeof cur !== 'object' || cur === null) return undefined;
    cur = (cur as Record<string, unknown>)[seg];
  }
  return cur;
};

/** Resolve a variable path across explicit scope prefixes or implicit fallback order. */
export const resolveVar = (path: string, scope: EvalScope): unknown => {
  const parts = path.trim().split('.').filter((one) => one !== '');
  if (parts.length === 0) return undefined;
  const head = parts[0] as string;
  const rest = parts.slice(1);
  if (head === 'run') return rest.length === 0 ? scope.run : readPath(scope.run, rest);
  if (head === 'conversation') return rest.length === 0 ? scope.conversation : readPath(scope.conversation, rest);
  if (head === 'contact') return rest.length === 0 ? scope.contact : readPath(scope.contact, rest);
  if (head === 'event') return rest.length === 0 ? scope.event : readPath(scope.event, rest);
  if (head === 'input') return rest.length === 0 ? scope.input?.text : readPath(scope.input, rest);

  // Unprefixed lookup order: run -> conversation -> contact -> event
  for (const bag of [scope.run, scope.conversation, scope.contact, scope.event]) {
    const val = readPath(bag, parts);
    if (val !== undefined) return val;
  }
  return undefined;
};

/** Write a variable into its target scope (`run.*`, `conversation.*`, `contact.*`, default `run`). */
export const writeVar = (path: string, value: unknown, scope: EvalScope): { layer: 'run' | 'conversation' | 'contact'; key: string } => {
  const parts = path.trim().split('.').filter((one) => one !== '');
  let layer: 'run' | 'conversation' | 'contact' = 'run';
  let keyParts = parts;
  if (parts[0] === 'run' || parts[0] === 'conversation' || parts[0] === 'contact') {
    layer = parts[0];
    keyParts = parts.slice(1);
  }
  const key = keyParts.join('.');
  const target = layer === 'run' ? scope.run : layer === 'conversation' ? scope.conversation : scope.contact;
  if (keyParts.length === 1 && keyParts[0] !== undefined) {
    target[keyParts[0]] = value;
  }
  else if (keyParts.length > 1) {
    let cur = target;
    for (let i = 0; i < keyParts.length - 1; i++) {
      const seg = keyParts[i] as string;
      if (seg === '__proto__' || seg === 'constructor' || seg === 'prototype') return { layer, key };
      if (typeof cur[seg] !== 'object' || cur[seg] === null || Array.isArray(cur[seg])) {
        cur[seg] = {};
      }
      cur = cur[seg] as Record<string, unknown>;
    }
    const last = keyParts[keyParts.length - 1] as string;
    if (last !== '__proto__' && last !== 'constructor' && last !== 'prototype') {
      cur[last] = value;
    }
  }
  return { layer, key };
};

/** Render `{{path}}` placeholders in a string (or recursively in objects/arrays). */
export const renderTemplate = (value: unknown, scope: EvalScope): unknown => {
  if (typeof value === 'string') {
    // Whole-string template preserves non-string values (numbers, objects, arrays)
    const exact = /^\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}$/.exec(value);
    if (exact) {
      const resolved = resolveVar(exact[1] as string, scope);
      return resolved === undefined ? '' : resolved;
    }
    return value.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_whole, path: string) => {
      const resolved = resolveVar(path, scope);
      if (resolved === undefined || resolved === null) return '';
      return typeof resolved === 'object' ? JSON.stringify(resolved) : String(resolved);
    });
  }
  if (Array.isArray(value)) return value.map((one) => renderTemplate(one, scope));
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = renderTemplate(v, scope);
    return out;
  }
  return value;
};

/** Parse a short duration string (`30s`, `5m`, `2h`, `500ms`) into milliseconds. */
export const parseDurationMs = (raw: string, fallbackMs = 30_000): number => {
  const match = /^\s*(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)?\s*$/i.exec(raw);
  if (!match) return fallbackMs;
  const n = Number(match[1]);
  const unit = (match[2] ?? 's').toLowerCase();
  if (unit === 'ms') return Math.round(n);
  if (unit === 's') return Math.round(n * 1000);
  if (unit === 'm') return Math.round(n * 60_000);
  if (unit === 'h') return Math.round(n * 3_600_000);
  if (unit === 'd') return Math.round(n * 86_400_000);
  return fallbackMs;
};

/** Validate a Brazilian CPF (11 digits) or CNPJ (14 digits). */
export const isValidBrDocument = (raw: string): boolean => {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 11) {
    if (/^(\d)\1{10}$/.test(digits)) return false;
    const calc = (len: number): number => {
      let sum = 0;
      for (let i = 0; i < len; i++) sum += Number(digits[i]) * (len + 1 - i);
      const rem = (sum * 10) % 11;
      return rem === 10 ? 0 : rem;
    };
    return calc(9) === Number(digits[9]) && calc(10) === Number(digits[10]);
  }
  if (digits.length === 14) {
    if (/^(\d)\1{13}$/.test(digits)) return false;
    const weights1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const weights2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const calc = (weights: number[]): number => {
      let sum = 0;
      for (let i = 0; i < weights.length; i++) sum += Number(digits[i]) * (weights[i] as number);
      const rem = sum % 11;
      return rem < 2 ? 0 : 11 - rem;
    };
    return calc(weights1) === Number(digits[12]) && calc(weights2) === Number(digits[13]);
  }
  return false;
};

/** Match user input against a flow matcher (no unbounded regex). */
export const matchInput = (
  kind: MatcherKind,
  input: { text: string; choiceKey?: string },
  expected?: string,
): { matched: boolean; captured: string } => {
  const text = input.text.trim();
  const lower = text.toLowerCase();
  const exp = (expected ?? '').trim();
  const expLower = exp.toLowerCase();

  if (kind === 'any') return { matched: text.length > 0, captured: text };
  if (kind === 'key') return { matched: input.choiceKey !== undefined && input.choiceKey === exp, captured: input.choiceKey ?? '' };
  if (kind === 'exact') return { matched: lower === expLower, captured: text };
  if (kind === 'contains') return { matched: expLower !== '' && lower.includes(expLower), captured: text };
  if (kind === 'prefix') return { matched: expLower !== '' && lower.startsWith(expLower), captured: text };
  if (kind === 'email') {
    const ok = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text);
    return { matched: ok, captured: text.toLowerCase() };
  }
  if (kind === 'phone') {
    const digits = text.replace(/\D/g, '');
    return { matched: digits.length >= 8 && digits.length <= 15, captured: digits };
  }
  if (kind === 'date') {
    const ok = /^(\d{4}-\d{2}-\d{2}|\d{2}\/\d{2}\/\d{4})$/.test(text);
    return { matched: ok, captured: text };
  }
  if (kind === 'br_document') {
    const digits = text.replace(/\D/g, '');
    return { matched: isValidBrDocument(digits), captured: digits };
  }
  if (kind === 'regex') {
    if (exp === '' || exp.length > 200 || text.length > 500) return { matched: false, captured: '' };
    try {
      const re = new RegExp(exp, 'i');
      const m = re.exec(text);
      return { matched: m !== null, captured: m?.[0] ?? '' };
    }
    catch {
      return { matched: false, captured: '' };
    }
  }
  return { matched: false, captured: '' };
};

/**
 * Safe non-JS boolean expression evaluator for `router` branch `when` conditions.
 * Supports: `exists`, `not`, `and`, `or`, parentheses, `==`, `!=`, `>`, `>=`, `<`, `<=`,
 * `contains`, `startsWith`, string/number/boolean literals, and variable paths.
 */
type Token =
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'op'; value: string }
  | { type: 'string'; value: string }
  | { type: 'number'; value: number }
  | { type: 'ident'; value: string };

const tokenize = (expr: string): Token[] => {
  const tokens: Token[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i] as string;
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '(') { tokens.push({ type: 'lparen' }); i++; continue; }
    if (ch === ')') { tokens.push({ type: 'rparen' }); i++; continue; }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      let buf = '';
      while (i < expr.length && expr[i] !== quote) {
        if (expr[i] === '\\' && i + 1 < expr.length) { i++; buf += expr[i]; i++; }
        else { buf += expr[i]; i++; }
      }
      if (i < expr.length) i++;
      tokens.push({ type: 'string', value: buf });
      continue;
    }
    const two = expr.slice(i, i + 2);
    if (two === '==' || two === '!=' || two === '>=' || two === '<=' || two === '&&' || two === '||') {
      tokens.push({ type: 'op', value: two === '&&' ? 'and' : two === '||' ? 'or' : two });
      i += 2;
      continue;
    }
    if (ch === '>' || ch === '<' || ch === '!') {
      tokens.push({ type: 'op', value: ch === '!' ? 'not' : ch });
      i++;
      continue;
    }
    if (/\d/.test(ch) || (ch === '-' && /\d/.test(expr[i + 1] ?? ''))) {
      let end = i + 1;
      while (end < expr.length && /[\d.]/.test(expr[end] as string)) end++;
      tokens.push({ type: 'number', value: Number(expr.slice(i, end)) });
      i = end;
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let end = i + 1;
      while (end < expr.length && /[a-zA-Z0-9_.-]/.test(expr[end] as string)) end++;
      const word = expr.slice(i, end);
      const lower = word.toLowerCase();
      if (lower === 'and' || lower === 'or' || lower === 'not' || lower === 'exists' || lower === 'contains' || lower === 'startswith') {
        tokens.push({ type: 'op', value: lower });
      }
      else {
        tokens.push({ type: 'ident', value: word });
      }
      i = end;
      continue;
    }
    throw new Error(`Unexpected character ${JSON.stringify(ch)} in expression`);
  }
  return tokens;
};

export const evalExpression = (expr: string, scope: EvalScope): boolean => {
  const tokens = tokenize(expr);
  let pos = 0;

  const peek = (): Token | undefined => tokens[pos];
  const next = (): Token | undefined => tokens[pos++];

  const parseOr = (): unknown => {
    let left = parseAnd();
    while (peek()?.type === 'op' && (peek() as { value: string }).value === 'or') {
      next();
      const right = parseAnd();
      left = Boolean(left) || Boolean(right);
    }
    return left;
  };

  const parseAnd = (): unknown => {
    let left = parseUnary();
    while (peek()?.type === 'op' && (peek() as { value: string }).value === 'and') {
      next();
      const right = parseUnary();
      left = Boolean(left) && Boolean(right);
    }
    return left;
  };

  const parseUnary = (): unknown => {
    if (peek()?.type === 'op' && (peek() as { value: string }).value === 'not') {
      next();
      return !Boolean(parseUnary());
    }
    return parseComparison();
  };

  const parseComparison = (): unknown => {
    const left = parsePrimary();
    const tok = peek();
    if (tok?.type !== 'op') return left;
    if (tok.value === 'exists') {
      next();
      return left !== undefined && left !== null && left !== '';
    }
    if (tok.value === '==' || tok.value === '!=' || tok.value === '>' || tok.value === '>=' || tok.value === '<' || tok.value === '<=' || tok.value === 'contains' || tok.value === 'startswith') {
      next();
      const right = parsePrimary();
      if (tok.value === '==') return left === right || String(left ?? '') === String(right ?? '');
      if (tok.value === '!=') return !(left === right || String(left ?? '') === String(right ?? ''));
      if (tok.value === '>') return Number(left) > Number(right);
      if (tok.value === '>=') return Number(left) >= Number(right);
      if (tok.value === '<') return Number(left) < Number(right);
      if (tok.value === '<=') return Number(left) <= Number(right);
      if (tok.value === 'contains') {
        if (Array.isArray(left)) return left.includes(right);
        return String(left ?? '').toLowerCase().includes(String(right ?? '').toLowerCase());
      }
      if (tok.value === 'startswith') {
        return String(left ?? '').toLowerCase().startsWith(String(right ?? '').toLowerCase());
      }
    }
    return left;
  };

  const parsePrimary = (): unknown => {
    const tok = next();
    if (tok === undefined) return undefined;
    if (tok.type === 'lparen') {
      const inner = parseOr();
      if (peek()?.type === 'rparen') next();
      return inner;
    }
    if (tok.type === 'string') return tok.value;
    if (tok.type === 'number') return tok.value;
    if (tok.type === 'ident') {
      if (tok.value === 'true') return true;
      if (tok.value === 'false') return false;
      if (tok.value === 'null') return null;
      return resolveVar(tok.value, scope);
    }
    return undefined;
  };

  return Boolean(parseOr());
};
