import { config } from './config.js';

function secrets() {
  const k = config.apiKey;
  if (!k || k.length < 8) return [];
  return [k, encodeURIComponent(k)];
}

// Strip the API key from anything that is about to be printed.
export function redact(value) {
  let s;
  if (value instanceof Error) s = `${value.name}: ${value.message}`;
  else if (typeof value === 'string') s = value;
  else {
    try { s = JSON.stringify(value); } catch { s = String(value); }
  }
  for (const k of secrets()) s = s.split(k).join('***');
  return s;
}

function write(stream, level, args) {
  const line = `${new Date().toISOString()} ${level} ${args.map(redact).join(' ')}`;
  stream.write(line + '\n');
}

export const log = {
  info: (...a) => write(process.stdout, 'info', a),
  warn: (...a) => write(process.stderr, 'warn', a),
  error: (...a) => write(process.stderr, 'error', a),
};
