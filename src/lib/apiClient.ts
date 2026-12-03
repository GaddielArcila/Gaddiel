export class BusinessRuleError extends Error {
  statusCode?: number;

  constructor(message: string, statusCode?: number) {
    super(message);
    this.name = 'BusinessRuleError';
    this.statusCode = statusCode;
  }
}

const localListeners = new Set<() => void>();

export function notifyLocalDataChanged(): void {
  for (const fn of localListeners) {
    try {
      fn();
    } catch {
      // Ignorar errores de listeners desmontados
    }
  }
}

export function subscribeLocalDataChanged(listener: () => void): () => void {
  localListeners.add(listener);
  return () => {
    localListeners.delete(listener);
  };
}

export async function apiFetch<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: unknown;
    notifyChange?: boolean;
  } = {}
): Promise<T> {
  const method = options.method || 'GET';
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  if (method !== 'GET') {
    headers['X-Requested-With'] = 'PanetonERP';
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(path, {
    method,
    credentials: 'include',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  let payload: unknown = null;
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    payload = await response.json().catch(() => null);
  }

  if (!response.ok) {
    const msg =
      payload &&
      typeof payload === 'object' &&
      'error' in payload &&
      typeof (payload as { error: unknown }).error === 'string'
        ? (payload as { error: string }).error
        : `Error de servidor (${response.status}).`;
    throw new BusinessRuleError(msg, response.status);
  }

  if (options.notifyChange) {
    notifyLocalDataChanged();
  }

  return payload as T;
}
