export interface NormalizedError {
  title: string;
  message: string;
  statusCode?: number;
}

export class AppError extends Error {
  title: string;
  statusCode?: number;
  service?: string;

  constructor(title: string, message: string, statusCode?: number, service?: string) {
    super(message);
    this.name = 'AppError';
    this.title = title;
    this.statusCode = statusCode;
    this.service = service;
  }
}

// Upstream services reverse-proxied by nginx (see nginx.conf)
const PROXIED_SERVICES: { prefix: string; name: string }[] = [
  { prefix: '/api/analyzer', name: 'Stream Analyzer API' },
  { prefix: '/api/orchestrator', name: 'Orchestrator API' },
];

export function resolveServiceName(url: string): string | undefined {
  try {
    const { pathname } = new URL(url, window.location.origin);
    return PROXIED_SERVICES.find(
      ({ prefix }) => pathname === prefix || pathname.startsWith(`${prefix}/`)
    )?.name;
  } catch {
    return undefined;
  }
}

// Statuses nginx emits itself when the upstream cannot serve the request
const GATEWAY_STATUS_REASONS: Record<number, string> = {
  502: 'is not reachable. The service may be down or refusing connections.',
  503: 'is temporarily unavailable.',
  504: 'did not respond in time.',
};

function isHtmlBody(body: string): boolean {
  return /^\s*<(!doctype\s+html|html)[\s>]/i.test(body);
}

function extractHtmlTitle(body: string): string | undefined {
  const doc = new DOMParser().parseFromString(body, 'text/html');
  return doc.title.trim() || doc.querySelector('h1')?.textContent?.trim() || undefined;
}

export async function parseResponseError(
  response: Response,
  contextTitle = 'Request Failed'
): Promise<AppError> {
  const status = response.status;
  const service = resolveServiceName(response.url);
  let rawBodyText = '';

  try {
    rawBodyText = await response.text();
  } catch {
    return new AppError(
      contextTitle,
      `HTTP ${status} - Failed to read response body`,
      status,
      service
    );
  }

  // Attempt to parse JSON error formats
  try {
    const json = JSON.parse(rawBodyText);

    // 1. Stream Analyzer API format: { "err": "string" }
    if (typeof json.err === 'string' && json.err.trim().length > 0) {
      return new AppError(
        contextTitle,
        json.err,
        status,
        service
      );
    }

    // 2. FastAPI validation error: { "detail": [...] }
    if (Array.isArray(json.detail)) {
      const messages = json.detail.map((d: { loc?: (string | number)[]; msg?: string; type?: string }) => {
        const field = d.loc ? d.loc.filter((part) => part !== 'body').join('.') : '';
        return field ? `${field}: ${d.msg}` : (d.msg || JSON.stringify(d));
      });
      return new AppError(
        'Validation Error',
        messages.join('\n') || 'Validation failed on submitted payload',
        status,
        service
      );
    }

    // 3. FastAPI simple detail: { "detail": "string" }
    if (typeof json.detail === 'string') {
      return new AppError(
        contextTitle,
        json.detail,
        status,
        service
      );
    }

    // 4. Generic JSON error or message
    if (typeof json.message === 'string') {
      return new AppError(contextTitle, json.message, status, service);
    }

    // 5. Fallback JSON representation
    return new AppError(
      contextTitle,
      `HTTP ${status}: ${response.statusText || 'Error'}`,
      status,
      service
    );
  } catch {
    // HTML error page, typically emitted by nginx when the upstream is unhealthy
    if (isHtmlBody(rawBodyText)) {
      const gatewayStatus = extractHtmlTitle(rawBodyText) || `HTTP ${status} ${response.statusText}`.trim();
      const reason = GATEWAY_STATUS_REASONS[status] ?? 'returned an unexpected error page.';
      return new AppError(
        contextTitle,
        `The ${service ?? 'upstream service'} ${reason}\nGateway response: ${gatewayStatus}`,
        status,
        service
      );
    }

    // Non-JSON response text
    return new AppError(
      contextTitle,
      rawBodyText || `HTTP ${status}: ${response.statusText || 'Server Error'}`,
      status,
      service
    );
  }
}
