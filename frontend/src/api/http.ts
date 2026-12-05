/** Non-2xx response. `message` is the service's `{ "err" | "error": "..." }` body when present. */
export class ApiError extends Error {
  readonly status: number;
  readonly url: string;

  constructor(status: number, message: string, url: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.url = url;
  }
}

async function request(url: string, accept: string, signal?: AbortSignal): Promise<Response> {
  const res = await fetch(url, { signal, headers: { Accept: accept } });
  if (res.ok) return res;

  let message = res.statusText || `HTTP ${res.status}`;
  try {
    const body: unknown = await res.json();
    if (body && typeof body === 'object') {
      // core-backend ErrResponse uses `err`; other services use `error`.
      if ('err' in body && typeof body.err === 'string') message = body.err;
      else if ('error' in body && typeof body.error === 'string') message = body.error;
    }
  } catch {
    // Body is not JSON (e.g. an nginx error page): keep the status text.
  }
  throw new ApiError(res.status, message, url);
}

export async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await request(url, 'application/json', signal);
  return (await res.json()) as T;
}

export async function getText(url: string, signal?: AbortSignal): Promise<string> {
  const res = await request(url, 'text/plain', signal);
  return res.text();
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return `${err.status} · ${err.message}`;
  if (err instanceof Error) return err.message;
  return String(err);
}
