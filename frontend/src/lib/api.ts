import { config } from "../config.ts";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

type Method = "GET" | "POST" | "PUT" | "PATCH";

/** Called on any 401 so the auth layer can drop an expired session. */
let onUnauthorized: ((token: string) => void) | null = null;
export function setUnauthorizedHandler(fn: (token: string) => void) {
  onUnauthorized = fn;
}

async function request<T>(base: string, method: Method, path: string, body?: unknown, token?: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(base + path, {
      method,
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      // Never send cookies or other ambient credentials.
      credentials: "omit"
    });
  } catch {
    throw new ApiError(0, "NETWORK", "Could not reach the server. Check your connection and try again.");
  }
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {}
  if (!res.ok) {
    if (res.status === 401 && token) onUnauthorized?.(token);
    throw new ApiError(res.status, data?.error?.code ?? `HTTP_${res.status}`, data?.error?.message ?? `Request failed (${res.status}).`, data?.error?.details);
  }
  return data as T;
}

const client = (base: string) => ({
  get: <T>(path: string, token?: string) => request<T>(base, "GET", path, undefined, token),
  post: <T>(path: string, body?: unknown, token?: string) => request<T>(base, "POST", path, body ?? {}, token),
  put: <T>(path: string, body: unknown, token?: string) => request<T>(base, "PUT", path, body, token),
  patch: <T>(path: string, body: unknown, token?: string) => request<T>(base, "PATCH", path, body, token)
});

/** Backend API (login, registration, admin, public election data). */
export const backend = client(config.backendUrl);
/** Relayer API. Requests here never carry a session token. */
export const relayerApi = {
  get: <T>(path: string) => request<T>(config.relayerUrl, "GET", path),
  post: <T>(path: string, body: unknown) => request<T>(config.relayerUrl, "POST", path, body)
};

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return "Something went wrong.";
}
