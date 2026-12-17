// Types and constants shared by the Worker and the dashboard.

export const APP_NAME = "Cubby";

/** Size of each chunk in a multipart upload. R2 requires equal-sized parts (except the last). */
export const PART_SIZE = 50 * 1024 * 1024;
/** Files up to this size are sent in a single request; larger ones use multipart upload. */
export const SINGLE_UPLOAD_MAX = 90 * 1024 * 1024;
/** Maximum size of a text paste. */
export const PASTE_MAX = 1024 * 1024;

/** A bundle is several files uploaded together behind one link. */
export type ItemKind = "link" | "file" | "paste" | "bundle";
export type ApiKeyScope = "upload" | "full";

export interface Item {
  slug: string;
  kind: ItemKind;
  status: "ready" | "pending";
  /** Public short URL. */
  url: string;
  target: string | null;
  filename: string | null;
  contentType: string | null;
  size: number | null;
  language: string | null;
  note: string | null;
  hasPassword: boolean;
  maxViews: number | null;
  views: number;
  isPrivate: boolean;
  inboxId: string | null;
  expiresAt: number | null;
  createdAt: number;
  updatedAt: number;
  /** Bundles only: how many files it holds. */
  fileCount?: number;
  /** Bundles only, on the single-item endpoint: its files (each `url` is under the bundle's). */
  files?: Item[];
}

/** Options accepted when creating any item. */
export interface CreateOptions {
  slug?: string;
  note?: string;
  password?: string;
  maxViews?: number | null;
  /** Seconds from now. */
  expiresIn?: number | null;
  /** Unix milliseconds. Takes precedence over expiresIn. */
  expiresAt?: number | null;
  private?: boolean;
}

export interface CreateLinkRequest extends CreateOptions {
  url: string;
}

export interface CreatePasteRequest extends CreateOptions {
  content: string;
  language?: string;
  title?: string;
}

export interface UpdateItemRequest {
  target?: string;
  note?: string | null;
  /** A string sets a new password, null removes it. */
  password?: string | null;
  maxViews?: number | null;
  expiresAt?: number | null;
  private?: boolean;
}

/** Upload options: a file sent with `bundle` joins that pending bundle and ignores its own options. */
export interface UploadOptions extends CreateOptions {
  bundle?: string;
}

export interface StartUploadRequest extends UploadOptions {
  filename: string;
  contentType?: string;
  size: number;
}

export interface StartUploadResponse {
  slug: string;
  uploadId: string;
  partSize: number;
  partCount: number;
}

export interface UploadedPart {
  partNumber: number;
  etag: string;
}

export interface ItemList {
  items: Item[];
  /** Pass as `before` to fetch the next page. Null when there are no more. */
  next: number | null;
}

export interface ItemStats {
  total: number;
  daily: { day: string; count: number }[];
  countries: { value: string; count: number }[];
  referrers: { value: string; count: number }[];
  devices: { value: string; count: number }[];
}

export type VisitAction = "visit" | "download" | "blocked";

/** One entry of the access log. */
export interface Visit {
  id: number;
  slug: string;
  at: number;
  /** `blocked`: a crawler that was refused. */
  action: VisitAction;
  ip: string;
  country: string | null;
  /** The network operator the IP belongs to. */
  network: string | null;
  device: string | null;
  userAgent: string | null;
  referrer: string | null;
  filename: string | null;
}

export interface VisitList {
  visits: Visit[];
  next: number | null;
}

export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  scope: ApiKeyScope;
  createdAt: number;
  lastUsedAt: number | null;
}

export interface CreatedApiKey extends ApiKey {
  /** The full key. Only returned once, at creation. */
  token: string;
}

export interface Inbox {
  id: string;
  url: string;
  name: string;
  note: string | null;
  maxFiles: number | null;
  maxFileSize: number | null;
  filesReceived: number;
  expiresAt: number | null;
  createdAt: number;
}

export interface CreateInboxRequest {
  name: string;
  note?: string;
  maxFiles?: number | null;
  maxFileSize?: number | null;
  expiresIn?: number | null;
}

/** What an inbox page shows to someone uploading. */
export interface PublicInbox {
  id: string;
  name: string;
  note: string | null;
  remainingFiles: number | null;
  maxFileSize: number;
  expiresAt: number | null;
}

export interface PublicConfig {
  name: string;
  publicBase: string;
  filesBase: string;
  maxFileSize: number;
  partSize: number;
  singleUploadMax: number;
  pasteMax: number;
  /** Whether a passkey is registered for the address the dashboard is opened on. */
  passkeys: boolean;
}

export interface Session {
  authenticated: boolean;
  via: "session" | "admin-token" | "api-key" | null;
  scope: ApiKeyScope | "admin" | null;
}

/** A passkey that can sign in to the dashboard. Binary fields elsewhere are base64url strings. */
export interface Passkey {
  id: string;
  name: string;
  /** Hostname it was registered on; it only works there. */
  rpId: string;
  /** Backed up by the authenticator (iCloud Keychain, Google Password Manager…), so it survives losing the device. */
  synced: boolean;
  createdAt: number;
  lastUsedAt: number | null;
}

export interface PasskeyRegistrationOptions {
  challenge: string;
  rp: { id: string; name: string };
  user: { id: string; name: string; displayName: string };
  pubKeyCredParams: { type: "public-key"; alg: number }[];
  excludeCredentials: { type: "public-key"; id: string }[];
  authenticatorSelection: { residentKey: "required"; requireResidentKey: true; userVerification: "required" };
  attestation: "none";
  timeout: number;
}

export interface PasskeyRegistration {
  name: string;
  id: string;
  clientDataJSON: string;
  authenticatorData: string;
  /** SubjectPublicKeyInfo, as the browser's getPublicKey() returns it. */
  publicKey: string;
  /** COSE algorithm, as the browser's getPublicKeyAlgorithm() returns it. */
  alg: number;
}

export interface PasskeyLoginOptions {
  challenge: string;
  rpId: string;
  userVerification: "required";
  timeout: number;
}

export interface PasskeyAssertion {
  id: string;
  clientDataJSON: string;
  authenticatorData: string;
  signature: string;
}

export interface ExportFile {
  app: string;
  version: 1;
  exportedAt: number;
  items: (Item & { content?: string; passwordHash?: string | null; bundleSlug?: string | null })[];
}

export interface ImportResult {
  imported: number;
  skipped: { slug: string; reason: string }[];
}

export interface ApiError {
  error: string;
}
