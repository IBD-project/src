import { AppError, parseResponseError, resolveServiceName } from './errorParser';
import { normalizePage, normalizePageSize } from './pagination';

export interface RequestOptions extends RequestInit {
  params?: Record<string, string | number | boolean | undefined | null>;
  timeoutMs?: number;
  errorContextTitle?: string;
}

export async function request<T>(
  baseUrl: string,
  path: string,
  options: RequestOptions = {}
): Promise<T> {
  const { params, timeoutMs = 15000, errorContextTitle, ...fetchInit } = options;

  // Build clean URL
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  let fullUrl = `${normalizedBase}${normalizedPath}`;

  if (params) {
    const searchParams = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null) {
        // Enforce page size used for queries in endpoints is one of 20, 25, 50, 100
        if (key === 'page_size' || key === 'pageSize') {
          searchParams.append(key, String(normalizePageSize(value)));
        } else if (key === 'page') {
          // Page must be >= 1; omit it otherwise so the API returns the first page
          const page = normalizePage(value);
          if (page !== undefined) searchParams.append(key, String(page));
        } else {
          searchParams.append(key, String(value));
        }
      }
    });
    const qs = searchParams.toString();
    if (qs) {
      fullUrl += (fullUrl.includes('?') ? '&' : '?') + qs;
    }
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  const headers = new Headers(fetchInit.headers || {});
  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }
  if (fetchInit.body && typeof fetchInit.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  try {
    const response = await fetch(fullUrl, {
      ...fetchInit,
      headers,
      signal: controller.signal,
    });

    if (!response.ok) {
      throw await parseResponseError(response, errorContextTitle);
    }

    // If 204 No Content or empty body
    if (response.status === 204) {
      return {} as T;
    }

    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = await response.json();
      return data as T;
    }

    const text = await response.text();
    return (text ? JSON.parse(text) : {}) as T;
  } catch (err: unknown) {
    if (err instanceof AppError) {
      throw err;
    }

    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new AppError(
        errorContextTitle || 'Request Timeout',
        `The request to ${fullUrl} timed out after ${timeoutMs / 1000}s.`,
        408
      );
    }

    if (err instanceof TypeError) {
      // Typically network offline, CORS blocked, or connection refused
      const service = resolveServiceName(normalizedBase);
      throw new AppError(
        errorContextTitle || 'Network Connection Error',
        `Failed to communicate with the ${service ?? `service at ${normalizedBase}`}. Please check if the service is running and accessible.`,
        0,
        service
      );
    }

    const message = err instanceof Error ? err.message : String(err);
    throw new AppError(errorContextTitle || 'Unexpected Error', message);
  } finally {
    clearTimeout(timeoutId);
  }
}

