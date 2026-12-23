export function assert(condition, message) { if (!condition) throw new Error(message); }
export function text(value, name, max = 50000, allowEmpty = false) {
  assert(typeof value === 'string' && (allowEmpty || value.trim()) && value.length <= max,
    `${name} 必须是${allowEmpty ? '' : '非空'}字符串，最长 ${max} 字符`);
  return value.trim();
}
export function list(value, name, max = 100) {
  assert(Array.isArray(value) && value.length <= max, `${name} 必须是数组，最多 ${max} 项`);
  return value;
}
export function integer(value, name, min, max) {
  assert(Number.isSafeInteger(value) && value >= min && value <= max, `${name} 必须是 ${min}..${max} 的整数`);
  return value;
}
export function oneOf(value, values, name) { assert(values.includes(value), `${name} 必须为 ${values.join(', ')}`); return value; }
export function publicUrl(value) {
  const url = new URL(text(value, 'url', 8192));
  assert(['https:', 'http:'].includes(url.protocol) && !url.username && !url.password, '只接受不含凭据的 HTTP(S) 来源 URL');
  return url.href;
}
export function plain(value, name) {
  assert(value && typeof value === 'object' && !Array.isArray(value), `${name} 必须是对象`);
  return value;
}
export function keys(value, allowed, name) {
  plain(value, name);
  assert(Object.keys(value).every(k => allowed.includes(k)), `${name} 含未知字段：${Object.keys(value).filter(k => !allowed.includes(k)).join(', ')}`);
}
