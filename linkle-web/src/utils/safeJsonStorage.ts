const DEFAULT_MAX_JSON_LENGTH = 512 * 1024;

export const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

interface StorageOptions {
  storage?: Storage;
  maxLength?: number;
}

interface ReadOptions extends StorageOptions {
  validate?: (value: unknown) => boolean;
  removeInvalid?: boolean;
}

/* eslint-disable no-redeclare -- TypeScript overloads distinguish validated and unvalidated reads. */
function read<T>(key: string, fallback: NoInfer<T>, options: ReadOptions & { validate: (value: unknown) => value is T }): T;
function read(key: string, fallback: unknown, options?: ReadOptions): unknown;
function read(key: string, fallback: unknown, options: ReadOptions = {}): unknown {
/* eslint-enable no-redeclare */
  const {
    storage = localStorage,
    validate,
    maxLength = DEFAULT_MAX_JSON_LENGTH,
    removeInvalid = true
  } = options;

  const raw = storage.getItem(key);
  if (raw === null) return fallback;

  if (raw.length > maxLength) {
    if (removeInvalid) storage.removeItem(key);
    return fallback;
  }

  try {
    const parsed: unknown = JSON.parse(raw);
    if (validate && !validate(parsed)) {
      if (removeInvalid) storage.removeItem(key);
      return fallback;
    }
    return parsed;
  } catch {
    if (removeInvalid) storage.removeItem(key);
    return fallback;
  }
}

function write(key: string, value: unknown, options: StorageOptions = {}): boolean {
  const { storage = localStorage, maxLength = DEFAULT_MAX_JSON_LENGTH } = options;
  try {
    const raw = JSON.stringify(value);
    if (raw === undefined || raw.length > maxLength) return false;
    storage.setItem(key, raw);
    return true;
  } catch {
    return false;
  }
}

export const safeJsonStorage = { read, write };
