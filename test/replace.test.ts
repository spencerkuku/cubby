import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { PART_SIZE } from "../src/shared/types";
import { runCleanup } from "../src/worker/lib/cleanup";
import { call, json, post, upload } from "./helpers";

/** Replace a file's content with a single PUT. */
function replace(slug: string, name: string | null, data: string, opts: { type?: string; token?: string | null } = {}) {
  const bytes = new TextEncoder().encode(data);
  return call(`/api/items/${slug}/file${name ? `/${encodeURIComponent(name)}` : ""}`, {
    method: "PUT",
    body: bytes,
    token: opts.token,
    headers: { "content-type": opts.type ?? "application/octet-stream", "content-length": String(bytes.byteLength) },
  });
}

describe("replace a file", () => {
  it("swaps the content and keeps the link, settings and views", async () => {
    const item = await json(upload("wrong.txt", "the wrong file", { query: "note=keep+me&maxViews=5", headers: { "x-password": "pw" } }));
    await call(`/${item.slug}`, { token: null, headers: { "x-password": "pw" } });

    const res = await replace(item.slug, "right.pdf", "%PDF-1.4 right");
    expect(res.status).toBe(200);
    const updated = await json(res);
    expect(updated.slug).toBe(item.slug);
    expect(updated.url).toBe(item.url);
    expect(updated.filename).toBe("right.pdf");
    expect(updated.contentType).toBe("application/pdf");
    expect(updated.size).toBe(14);
    expect(updated.note).toBe("keep me");
    expect(updated.maxViews).toBe(5);
    expect(updated.hasPassword).toBe(true);
    expect(updated.createdAt).toBe(item.createdAt);

    const before = (await json(call(`/api/items/${item.slug}`))).views;
    const owner = await call(`/api/items/${item.slug}/content`);
    expect(await owner.text()).toBe("%PDF-1.4 right");
    expect(owner.headers.get("content-disposition")).toContain("right.pdf");
    expect((await json(call(`/api/items/${item.slug}`))).views).toBe(before);
  });

  it("serves the new file to visitors at the same link", async () => {
    const item = await json(upload("a.txt", "old"));
    const etag = (await call(`/${item.slug}`, { token: null })).headers.get("etag")!;
    await replace(item.slug, "b.txt", "brand new");
    const res = await call(`/${item.slug}`, { token: null, headers: { "if-none-match": etag } });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("brand new");
    expect(res.headers.get("content-disposition")).toContain("b.txt");
  });

  it("keeps the filename when none is given", async () => {
    const item = await json(upload("same.txt", "v1"));
    const updated = await json(replace(item.slug, null, "v2!"));
    expect(updated.filename).toBe("same.txt");
    expect(updated.size).toBe(3);
  });

  it("needs a full-scope key and only works on files", async () => {
    const item = await json(upload("guarded.txt", "original"));
    const key = await json(post("/api/keys", { name: "uploader", scope: "upload" }));
    expect((await replace(item.slug, "x.txt", "hijacked", { token: key.token })).status).toBe(403);
    expect((await replace(item.slug, "x.txt", "hijacked", { token: null })).status).toBe(401);
    expect(await (await call(`/${item.slug}`, { token: null })).text()).toBe("original");

    const link = await json(post("/api/links", { url: "https://example.org/" }));
    expect((await replace(link.slug, "x.txt", "nope")).status).toBe(400);
    expect((await replace("does-not-exist", "x.txt", "nope")).status).toBe(404);
  });

  it("replaces a file inside a bundle and updates the bundle's size", async () => {
    const bundle = await json(post("/api/bundles", {}));
    const a = await json(upload("a.txt", "alpha", { query: `bundle=${bundle.slug}` }));
    await upload("b.txt", "bravo!", { query: `bundle=${bundle.slug}` });
    await post(`/api/bundles/${bundle.slug}/complete`, {});

    const updated = await json(replace(a.slug, "a2.txt", "a much longer alpha"));
    expect(updated.url).toBe(a.url);
    const fresh = await json(call(`/api/items/${bundle.slug}`));
    expect(fresh.size).toBe(19 + 6);
    expect(fresh.files.map((f: { filename: string }) => f.filename).sort()).toEqual(["a2.txt", "b.txt"]);
    expect(await (await call(`/${bundle.slug}/${a.slug}`, { token: null })).text()).toBe("a much longer alpha");
  });
});

describe("replace a file in parts", () => {
  const base = (slug: string) => `/api/items/${slug}/file/uploads`;
  const putPart = (slug: string, uploadId: string, n: number, data: Uint8Array) =>
    call(`${base(slug)}/${n}?uploadId=${encodeURIComponent(uploadId)}`, {
      method: "PUT",
      body: data,
      headers: { "content-length": String(data.byteLength) },
    });

  it("keeps serving the old file until the upload completes", async () => {
    const item = await json(upload("small.txt", "old content"));
    const size = PART_SIZE + 10;
    const start = await json(post(base(item.slug), { filename: "big.bin", size }));
    expect(start.slug).toBe(item.slug);
    expect(start.partCount).toBe(2);

    expect((await putPart(item.slug, "nope", 1, new Uint8Array(10))).status).toBe(404);
    expect((await putPart(item.slug, start.uploadId, 2, new Uint8Array(3))).status).toBe(400);
    const parts = [
      await json(putPart(item.slug, start.uploadId, 1, new Uint8Array(PART_SIZE).fill(1))),
      await json(putPart(item.slug, start.uploadId, 2, new Uint8Array(10).fill(2))),
    ];

    // Mid-upload: still the old file, and the cleanup job leaves both it and the upload alone.
    await runCleanup(env);
    expect(await (await call(`/${item.slug}`, { token: null })).text()).toBe("old content");
    expect((await json(call(`/api/items/${item.slug}`))).filename).toBe("small.txt");

    const done = await json(post(`${base(item.slug)}/complete`, { uploadId: start.uploadId, parts }));
    expect(done.slug).toBe(item.slug);
    expect(done.filename).toBe("big.bin");
    expect(done.size).toBe(size);
    expect(done.status).toBe("ready");

    const res = await call(`/${item.slug}`, { token: null, headers: { range: `bytes=${PART_SIZE - 1}-${PART_SIZE}` } });
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([1, 2]);
    // The upload is used up.
    expect((await post(`${base(item.slug)}/complete`, { uploadId: start.uploadId, parts })).status).toBe(404);
  });

  it("leaves the file untouched when the upload is cancelled or abandoned", async () => {
    const item = await json(upload("keep.txt", "keep me"));
    const start = await json(post(base(item.slug), { filename: "never.bin", size: 10 }));
    await putPart(item.slug, start.uploadId, 1, new Uint8Array(10));
    expect((await call(`${base(item.slug)}?uploadId=${encodeURIComponent(start.uploadId)}`, { method: "DELETE" })).status).toBe(204);
    expect((await putPart(item.slug, start.uploadId, 1, new Uint8Array(10))).status).toBe(404);

    // An abandoned one is dropped by the cleanup job a day later.
    const stale = await json(post(base(item.slug), { filename: "never.bin", size: 10 }));
    await runCleanup(env, Date.now() + 25 * 3600 * 1000);
    expect((await putPart(item.slug, stale.uploadId, 1, new Uint8Array(10))).status).toBe(404);

    const res = await call(`/${item.slug}`, { token: null });
    expect(await res.text()).toBe("keep me");
    expect((await json(call(`/api/items/${item.slug}`))).filename).toBe("keep.txt");
  });

  it("drops unfinished uploads when the file is deleted", async () => {
    const item = await json(upload("gone.txt", "bye"));
    const start = await json(post(base(item.slug), { filename: "x.bin", size: 10 }));
    expect((await call(`/api/items/${item.slug}`, { method: "DELETE" })).status).toBe(204);
    const left = await env.DB.prepare("SELECT COUNT(*) AS n FROM replacements WHERE upload_id = ?1").bind(start.uploadId).first<{ n: number }>();
    expect(left!.n).toBe(0);
  });
});
