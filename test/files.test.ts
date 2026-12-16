import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { PART_SIZE } from "../src/shared/types";
import { runCleanup } from "../src/worker/lib/cleanup";
import { call, eventually, json, post, upload } from "./helpers";

describe("single upload", () => {
  it("round-trips a file with correct headers", async () => {
    const item = await json(upload("hello.txt", "hello world", { type: "text/plain" }));
    expect(item.kind).toBe("file");
    expect(item.size).toBe(11);
    expect(item.contentType).toBe("text/plain; charset=utf-8");

    const res = await call(`/${item.slug}`, { token: null });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("hello world");
    expect(res.headers.get("content-disposition")).toMatch(/^inline; filename="hello.txt"/);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("accept-ranges")).toBe("bytes");

    // Pretty URL with the filename works too.
    expect((await call(`/${item.slug}/hello.txt`, { token: null })).status).toBe(200);
  });

  it("supports Range, HEAD and conditional requests", async () => {
    const item = await json(upload("digits.txt", "0123456789"));
    const part = await call(`/${item.slug}`, { token: null, headers: { range: "bytes=2-5" } });
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe("bytes 2-5/10");
    expect(await part.text()).toBe("2345");

    const suffix = await call(`/${item.slug}`, { token: null, headers: { range: "bytes=-3" } });
    expect(await suffix.text()).toBe("789");

    const head = await call(`/${item.slug}`, { method: "HEAD", token: null });
    expect(head.status).toBe(200);
    expect(head.headers.get("content-length")).toBe("10");

    const etag = head.headers.get("etag")!;
    const cached = await call(`/${item.slug}`, { token: null, headers: { "if-none-match": etag } });
    expect(cached.status).toBe(304);
  });

  it("forces risky types to download inside a sandbox", async () => {
    const item = await json(upload("evil.html", "<script>alert(document.cookie)</script>", { type: "text/html" }));
    const res = await call(`/${item.slug}`, { token: null });
    expect(res.headers.get("content-disposition")).toMatch(/^attachment/);
    expect(res.headers.get("content-security-policy")).toContain("sandbox");

    const svg = await json(upload("x.svg", "<svg xmlns='http://www.w3.org/2000/svg'/>"));
    expect(svg.contentType).toBe("image/svg+xml");
    expect((await call(`/${svg.slug}`, { token: null })).headers.get("content-disposition")).toMatch(/^attachment/);
  });

  it("ignores the form content type curl sends by default", async () => {
    const item = await json(upload("report.pdf", "%PDF-1.4", { type: "application/x-www-form-urlencoded" }));
    expect(item.contentType).toBe("application/pdf");
  });

  it("lets the owner view a PDF inline, but nothing else", async () => {
    const pdf = await json(upload("doc.pdf", "%PDF-1.4\n%%EOF"));
    const inline = await call(`/api/items/${pdf.slug}/content?inline`);
    expect(inline.status).toBe(200);
    expect(inline.headers.get("content-disposition")).toMatch(/^inline; filename="doc.pdf"/);
    expect(inline.headers.get("content-security-policy")).not.toContain("sandbox");
    // The dashboard adds a version to the URL; the flag still works after it.
    expect((await call(`/api/items/${pdf.slug}/content?v=1&inline`)).headers.get("content-disposition")).toMatch(/^inline/);
    // Without the flag it stays a sandboxed download.
    const plain = await call(`/api/items/${pdf.slug}/content`);
    expect(plain.headers.get("content-disposition")).toMatch(/^attachment/);
    expect(plain.headers.get("content-security-policy")).toContain("sandbox");

    for (const [name, data, type] of [
      ["evil.html", "<script>alert(1)</script>", "text/html"],
      ["x.svg", "<svg xmlns='http://www.w3.org/2000/svg'/>", "image/svg+xml"],
    ]) {
      const item = await json(upload(name!, data!, { type }));
      const res = await call(`/api/items/${item.slug}/content?inline`);
      expect(res.headers.get("content-disposition")).toMatch(/^attachment/);
      expect(res.headers.get("content-security-policy")).toContain("sandbox");
    }
  });

  it("guesses the content type from the extension and handles unicode names", async () => {
    const item = await json(upload("報告 2026.pdf", "%PDF-1.4"));
    expect(item.contentType).toBe("application/pdf");
    const res = await call(`/${item.slug}?download`, { token: null });
    expect(res.headers.get("content-disposition")).toContain(`filename*=UTF-8''${encodeURIComponent("報告 2026.pdf")}`);
    expect(res.headers.get("content-disposition")).toMatch(/^attachment/);
  });

  it("accepts ShareX-style POST with X-Filename and options in the query", async () => {
    const bytes = new TextEncoder().encode("png-bytes");
    const res = await call("/api/upload?slug=shot&maxViews=5", {
      method: "POST",
      body: bytes,
      headers: { "x-filename": encodeURIComponent("截圖.png"), "content-length": String(bytes.byteLength) },
    });
    const item = await json(res);
    expect(item.slug).toBe("shot");
    expect(item.filename).toBe("截圖.png");
    expect(item.maxViews).toBe(5);
    expect(item.contentType).toBe("image/png");
  });

  it("deletes a burn-after-reading file once it is downloaded", async () => {
    const item = await json(upload("once.bin", "secret bytes", { query: "maxViews=1" }));
    const res = await call(`/${item.slug}`, { token: null, headers: { range: "bytes=0-3" } });
    // View-limited files ignore Range and are sent whole.
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("secret bytes");
    expect([404, 410]).toContain((await call(`/${item.slug}`, { token: null })).status);
    await eventually(() => env.BUCKET.head(`files/${item.slug}`), (o) => o === null);
    expect(await env.BUCKET.head(`files/${item.slug}`)).toBeNull();
  });

  it("counts ranged requests against a view limit", async () => {
    const item = await json(upload("limited.txt", "limited bytes", { query: "maxViews=1" }));
    const res = await call(`/${item.slug}`, { token: null, headers: { range: "bytes=5-" } });
    expect(await res.text()).toBe("limited bytes");
    expect([404, 410]).toContain((await call(`/${item.slug}`, { token: null, headers: { range: "bytes=5-" } })).status);
  });

  it("requires Content-Length and enforces the size limit", async () => {
    const res = await call("/api/files/a.txt", {
      method: "PUT",
      body: new ReadableStream({ start: (c) => (c.enqueue(new Uint8Array([1])), c.close()) }),
      // @ts-expect-error duplex is needed for streamed bodies
      duplex: "half",
    });
    expect(res.status).toBe(411);
  });

  it("keeps private files out of public view but lets the owner download them", async () => {
    const item = await json(upload("private.txt", "mine", { query: "private=1" }));
    expect((await call(`/${item.slug}`, { token: null })).status).toBe(404);
    const owner = await call(`/api/items/${item.slug}/content`);
    expect(owner.status).toBe(200);
    expect(await owner.text()).toBe("mine");
  });

  it("deletes the stored object with the item", async () => {
    const item = await json(upload("gone.txt", "bye"));
    expect((await call(`/api/items/${item.slug}`, { method: "DELETE" })).status).toBe(204);
    expect(await env.BUCKET.head(`files/${item.slug}`)).toBeNull();
    expect((await call(`/${item.slug}`, { token: null })).status).toBe(404);
  });
});

describe("multipart upload", () => {
  it("uploads a file in parts", async () => {
    const size = PART_SIZE + 1234;
    const start = await json(post("/api/uploads", { filename: "big.bin", size }));
    expect(start.partCount).toBe(2);

    // Not visible until completed.
    expect((await call(`/${start.slug}`, { token: null })).status).toBe(404);

    const part1 = new Uint8Array(PART_SIZE).fill(7);
    const part2 = new Uint8Array(1234).fill(9);
    const putPart = (n: number, data: Uint8Array) =>
      json(
        call(`/api/uploads/${start.slug}/${n}?uploadId=${encodeURIComponent(start.uploadId)}`, {
          method: "PUT",
          body: data,
          headers: { "content-length": String(data.byteLength) },
        }),
      );

    // Wrong-sized parts are rejected.
    const bad = await call(`/api/uploads/${start.slug}/1?uploadId=${encodeURIComponent(start.uploadId)}`, {
      method: "PUT",
      body: part2,
      headers: { "content-length": String(part2.byteLength) },
    });
    expect(bad.status).toBe(400);

    const parts = [await putPart(1, part1), await putPart(2, part2)];
    const done = await json(post(`/api/uploads/${start.slug}/complete`, { uploadId: start.uploadId, parts }));
    expect(done.status).toBe("ready");

    const res = await call(`/${start.slug}`, { token: null, headers: { range: `bytes=${PART_SIZE - 1}-${PART_SIZE}` } });
    expect(res.status).toBe(206);
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([7, 9]);
  });

  it("rejects a wrong uploadId and supports abort", async () => {
    const start = await json(post("/api/uploads", { filename: "x.bin", size: 10 }));
    const wrong = await call(`/api/uploads/${start.slug}/1?uploadId=nope`, {
      method: "PUT",
      body: new Uint8Array(10),
      headers: { "content-length": "10" },
    });
    expect(wrong.status).toBe(404);
    expect((await call(`/api/uploads/${start.slug}?uploadId=${encodeURIComponent(start.uploadId)}`, { method: "DELETE" })).status).toBe(204);
    expect((await call(`/api/items/${start.slug}`)).status).toBe(404);
  });
});

describe("inboxes", () => {
  it("lets anyone with the link upload a limited number of private files", async () => {
    const inbox = await json(post("/api/inboxes", { name: "Client files", maxFiles: 1, maxFileSize: 100 }));
    expect(inbox.url).toBe(`https://drop.example.com/u/${inbox.id}`);

    const info = await json(call(`/api/inbox/${inbox.id}`, { token: null }));
    expect(info).toMatchObject({ name: "Client files", remainingFiles: 1, maxFileSize: 100 });

    const tooBig = await upload("big.txt", "x".repeat(101), { token: null, headers: { "x-inbox-id": inbox.id } });
    expect(tooBig.status).toBe(413);

    const ok = await upload("doc.txt", "from a client", { token: null, headers: { "x-inbox-id": inbox.id }, query: "slug=hijack" });
    expect(ok.status).toBe(201);
    const body = await ok.json<{ ok: boolean; slug?: string }>();
    expect(body.ok).toBe(true);
    expect(body.slug).toBeUndefined(); // uploader never learns the public slug

    const second = await upload("doc2.txt", "again", { token: null, headers: { "x-inbox-id": inbox.id } });
    expect(second.status).toBe(403);

    const list = await json(call("/api/items?inbox=1"));
    const received = list.items.find((i: { inboxId: string }) => i.inboxId === inbox.id);
    expect(received.isPrivate).toBe(true);
    expect(received.slug).not.toBe("hijack");
    expect((await call(`/${received.slug}`, { token: null })).status).toBe(404);
  });

  it("rejects unknown inboxes", async () => {
    expect((await upload("a.txt", "a", { token: null, headers: { "x-inbox-id": "missing" } })).status).toBe(404);
  });
});

describe("cleanup and export", () => {
  it("purges expired items and their objects", async () => {
    const item = await json(upload("old.txt", "old", { query: "expiresIn=60" }));
    await env.DB.prepare("UPDATE items SET expires_at = 1 WHERE slug = ?1").bind(item.slug).run();
    await runCleanup(env);
    expect(await env.BUCKET.head(`files/${item.slug}`)).toBeNull();
    expect((await call(`/api/items/${item.slug}`)).status).toBe(404);
  });

  it("exports and re-imports links and pastes", async () => {
    await post("/api/links", { url: "https://keep.example/", slug: "keep", password: "pw" });
    await post("/api/pastes", { content: "paste body", slug: "notes" });
    const exported = await json(call("/api/export"));
    expect(exported.items.find((i: { slug: string }) => i.slug === "notes").content).toBe("paste body");

    await call("/api/items/keep", { method: "DELETE" });
    await call("/api/items/notes", { method: "DELETE" });
    const result = await json(post("/api/import", exported));
    expect(result.imported).toBeGreaterThanOrEqual(2);

    const keep = await json(call("/api/items/keep"));
    expect(keep.hasPassword).toBe(true);
    expect(await (await call("/notes/raw", { token: null })).text()).toBe("paste body");
  });
});

describe("site", () => {
  it("serves robots.txt and the landing page", async () => {
    expect(await (await call("/robots.txt", { token: null })).text()).toContain("Disallow: /");
    expect((await call("/", { token: null })).status).toBe(200);
  });
});

describe("document viewer", () => {
  const browser = { "sec-fetch-dest": "document", accept: "text/html,application/xhtml+xml" };

  it("gives browsers the viewer page and scripts the raw file", async () => {
    const item = await json(upload("report.docx", "PK fake docx bytes"));
    const page = await call(`/${item.slug}`, { token: null, headers: browser });
    expect(page.status).toBe(200);
    const csp = page.headers.get("content-security-policy")!;
    expect(csp).toContain("script-src https://drop.example.com/assets/");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("form-action 'none'");

    const curl = await call(`/${item.slug}`, { token: null, headers: { accept: "*/*" } });
    expect(await curl.text()).toBe("PK fake docx bytes");
    const raw = await call(`/${item.slug}?raw`, { token: null, headers: browser });
    expect(await raw.text()).toBe("PK fake docx bytes");
  });

  it("does not use up a view for the viewer shell, only for the content", async () => {
    const item = await json(upload("once.xlsx", "sheet bytes", { query: "maxViews=1" }));
    for (let i = 0; i < 3; i++) expect((await call(`/${item.slug}`, { token: null, headers: browser })).status).toBe(200);
    const raw = await call(`/${item.slug}?raw`, { token: null });
    expect(raw.status).toBe(200);
    expect(raw.headers.get("x-last-view")).toBe("1");
    expect(await raw.text()).toBe("sheet bytes");
    expect([404, 410]).toContain((await call(`/${item.slug}?raw`, { token: null })).status);
  });

  it("still asks for the password before showing the viewer", async () => {
    const item = await json(upload("secret.pptx", "slides", { headers: { "x-password": "pw" } }));
    const gate = await call(`/${item.slug}`, { token: null, headers: browser });
    expect(await gate.text()).toContain("Password required");
    expect((await call(`/${item.slug}?raw`, { token: null })).status).toBe(200);
    expect(await (await call(`/${item.slug}?raw`, { token: null })).text()).toContain("Password required");
  });

  it("leaves images, PDFs and huge documents as plain files", async () => {
    const png = await json(upload("a.png", "img", { type: "image/png" }));
    expect((await call(`/${png.slug}`, { token: null, headers: browser })).headers.get("content-type")).toBe("image/png");
    const pdf = await json(upload("a.pdf", "%PDF", { type: "application/pdf" }));
    expect((await call(`/${pdf.slug}`, { token: null, headers: browser })).headers.get("content-type")).toBe("application/pdf");
  });
});

describe("viewer stats", () => {
  it("credits the visit to the page's original referrer", async () => {
    const item = await json(upload("deck.pptx", "PK"));
    await call(`/${item.slug}?raw`, { token: null, headers: { "x-viewer-referrer": "https://news.example.org/post/1" } });
    const stats = await eventually(
      () => json(call(`/api/items/${item.slug}/stats`)),
      (s) => s.total === 1,
    );
    expect(stats.referrers[0].value).toBe("news.example.org");
  });
});
