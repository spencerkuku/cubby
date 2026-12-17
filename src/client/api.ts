import type {
  ApiKey,
  CreateInboxRequest,
  CreateLinkRequest,
  CreateOptions,
  CreatePasteRequest,
  CreatedApiKey,
  ImportResult,
  Inbox,
  Item,
  ItemList,
  ItemStats,
  Passkey,
  PasskeyAssertion,
  PasskeyLoginOptions,
  PasskeyRegistration,
  PasskeyRegistrationOptions,
  PublicConfig,
  PublicInbox,
  Session,
  UpdateItemRequest,
  VisitList,
} from "../shared/types";
import { localizeError } from "./i18n";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(localizeError(status, message));
  }
}

/** Fetch JSON from the API. The session cookie is sent automatically; the header is the CSRF guard. */
export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("x-requested-with", "fetch");
  if (typeof init.body === "string") headers.set("content-type", "application/json");
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { ...init, headers, credentials: "same-origin" });
  } catch {
    throw new ApiError(0, "Network error.");
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({ error: `Request failed (${res.status}).` }));
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error ?? `Request failed (${res.status}).`);
  return data as T;
}

const body = (value: unknown) => JSON.stringify(value);

export const api = {
  config: () => request<PublicConfig>("/config"),
  session: () => request<Session>("/session"),
  login: (token: string) => request<Session>("/session", { method: "POST", body: body({ token }) }),
  logout: () => request<void>("/session", { method: "DELETE" }),
  signOutEverywhere: () => request<void>("/session/revoke-all", { method: "POST" }),

  passkeys: () => request<Passkey[]>("/passkeys"),
  passkeyOptions: () => request<PasskeyRegistrationOptions>("/passkeys/options", { method: "POST" }),
  createPasskey: (req: PasskeyRegistration) => request<Passkey>("/passkeys", { method: "POST", body: body(req) }),
  deletePasskey: (id: string) => request<void>(`/passkeys/${encodeURIComponent(id)}`, { method: "DELETE" }),
  passkeyLoginOptions: () => request<PasskeyLoginOptions>("/passkeys/login/options", { method: "POST" }),
  passkeyLogin: (req: PasskeyAssertion) => request<Session>("/passkeys/login", { method: "POST", body: body(req) }),

  items: (params: { kind?: string; q?: string; before?: number | null; inbox?: boolean }) => {
    const qs = new URLSearchParams();
    if (params.kind) qs.set("kind", params.kind);
    if (params.q) qs.set("q", params.q);
    if (params.before) qs.set("before", String(params.before));
    if (params.inbox) qs.set("inbox", "1");
    return request<ItemList>(`/items?${qs}`);
  },
  item: (slug: string) => request<Item>(`/items/${encodeURIComponent(slug)}`),
  updateItem: (slug: string, patch: UpdateItemRequest) =>
    request<Item>(`/items/${encodeURIComponent(slug)}`, { method: "PATCH", body: body(patch) }),
  deleteItem: (slug: string) => request<void>(`/items/${encodeURIComponent(slug)}`, { method: "DELETE" }),
  stats: (slug: string, days = 30) => request<ItemStats>(`/items/${encodeURIComponent(slug)}/stats?days=${days}`),

  visits: (params: { slug?: string; q?: string; before?: number; since?: number; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params.slug) qs.set("slug", params.slug);
    if (params.q) qs.set("q", params.q);
    if (params.before) qs.set("before", String(params.before));
    if (params.since) qs.set("since", String(params.since));
    if (params.limit) qs.set("limit", String(params.limit));
    return request<VisitList>(`/visits?${qs}`);
  },

  createLink: (req: CreateLinkRequest) => request<Item>("/links", { method: "POST", body: body(req) }),
  createPaste: (req: CreatePasteRequest) => request<Item>("/pastes", { method: "POST", body: body(req) }),
  createBundle: (req: CreateOptions) => request<Item>("/bundles", { method: "POST", body: body(req) }),
  completeBundle: (slug: string) => request<Item>(`/bundles/${encodeURIComponent(slug)}/complete`, { method: "POST" }),

  keys: () => request<ApiKey[]>("/keys"),
  createKey: (name: string, scope: "upload" | "full") => request<CreatedApiKey>("/keys", { method: "POST", body: body({ name, scope }) }),
  deleteKey: (id: string) => request<void>(`/keys/${id}`, { method: "DELETE" }),

  inboxes: () => request<Inbox[]>("/inboxes"),
  createInbox: (req: CreateInboxRequest) => request<Inbox>("/inboxes", { method: "POST", body: body(req) }),
  deleteInbox: (id: string) => request<void>(`/inboxes/${id}`, { method: "DELETE" }),
  publicInbox: (id: string) => request<PublicInbox>(`/inbox/${encodeURIComponent(id)}`),

  importData: (json: string) => request<ImportResult>("/import", { method: "POST", body: json }),
};
