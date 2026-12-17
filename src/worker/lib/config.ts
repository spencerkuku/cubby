import { PART_SIZE, PASTE_MAX, SINGLE_UPLOAD_MAX, APP_NAME, type PublicConfig } from "../../shared/types";

/** Hostname of the dedicated file origin, if configured. */
export function filesHost(env: Env): string | null {
  const host = env.FILES_HOST?.trim().toLowerCase();
  return host ? host : null;
}

export function maxFileSize(env: Env): number {
  const n = Number(env.MAX_FILE_SIZE);
  return Number.isFinite(n) && n > 0 ? n : 5 * 1024 ** 3;
}

/**
 * Base URLs for generated links. The public base is the origin the request came in on
 * (unless that is the files host); files use FILES_HOST when set.
 */
export function bases(env: Env, requestUrl: string): { publicBase: string; filesBase: string } {
  const url = new URL(requestUrl);
  const fh = filesHost(env);
  const publicBase = url.origin;
  const filesBase = fh ? `${url.protocol}//${fh}` : publicBase;
  return { publicBase, filesBase };
}

export function publicConfig(env: Env, requestUrl: string, passkeys: boolean): PublicConfig {
  return {
    name: APP_NAME,
    ...bases(env, requestUrl),
    maxFileSize: maxFileSize(env),
    partSize: PART_SIZE,
    singleUploadMax: SINGLE_UPLOAD_MAX,
    pasteMax: PASTE_MAX,
    passkeys,
  };
}
