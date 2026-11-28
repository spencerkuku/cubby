import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { runCleanup } from "../src/worker/lib/cleanup";
import { call, json, post, upload } from "./helpers";

const ip = () => ({ "cf-connecting-ip": `203.0.113.${Math.floor(Math.random() * 250) + 1}-${crypto.randomUUID()}` });

describe("access control", () => {
  it("refuses every management route without credentials", async () => {
    const routes: [string, string][] = [
      ["GET", "/api/items"],
      ["GET", "/api/items/x"],
      ["PATCH", "/api/items/x"],
      ["DELETE", "/api/items/x"],
      ["GET", "/api/items/x/stats"],
      ["GET", "/api/items/x/content"],
      ["POST", "/api/links"],
      ["POST", "/api/pastes"],
      ["PUT", "/api/files/a.txt"],
      ["POST", "/api/uploads"],
      ["GET", "/api/keys"],
      ["POST", "/api/keys"],
      ["DELETE", "/api/keys/x"],
      ["GET", "/api/inboxes"],
      ["POST", "/api/inboxes"],
      ["GET", "/api/export"],
      ["POST", "/api/import"],
    ];
    for (const [method, path] of routes) {
      const res = await call(path, { method, token: null, body: method === "GET" || method === "DELETE" ? undefined : "{}" });
      expect(res.status, `${method} ${path}`).toBe(401);
    }
  });

  it("keeps upload keys away from listing, export and key management", async () => {
    const key = (await json(post("/api/keys", { name: "u", scope: "upload" }))).token as string;
    for (const [method, path] of [
      ["GET", "/api/items"],
      ["GET", "/api/inboxes"],
      ["GET", "/api/export"],
      ["GET", "/api/keys"],
      ["POST", "/api/keys"],
      ["POST", "/api/import"],
    ]) {
      const res = await call(path!, { method, token: key, body: method === "POST" ? "{}" : undefined });
      expect(res.status, `${method} ${path}`).toBe(403);
    }
  });

  it("throttles admin-token guessing via the Bearer header", async () => {
    const headers = ip();
    let last = 0;
    for (let i = 0; i < 125; i++) {
      last = (await call("/api/items", { token: `wrong-token-guess-${i}`, headers })).status;
      if (last === 429) break;
    }
    expect(last).toBe(429);
    // Even the right token is refused from that client until the window passes.
    expect((await call("/api/items", { headers })).status).toBe(429);
  });

  it("throttles password guesses on a protected link", async () => {
    const item = await json(post("/api/links", { url: "https://example.org/", password: "pw" }));
    const headers = { ...ip(), "content-type": "application/x-www-form-urlencoded" };
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      statuses.push((await call(`/${item.slug}/unlock`, { method: "POST", token: null, headers, body: "password=nope" })).status);
    }
    expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
  });

  it("does not log in when the token is not a string", async () => {
    expect((await post("/api/session", { token: ["x"] }, null)).status).toBe(401);
    expect((await post("/api/session", { token: { a: 1 } }, null)).status).toBe(401);
  });
});

describe("hostile uploads", () => {
  for (const [name, type] of [
    ["page.html", "text/html"],
    ["pic.svg", "image/svg+xml"],
    ["app.js", "text/javascript"],
    ["x.xml", "application/xml"],
  ]) {
    it(`never renders ${name} inline`, async () => {
      const item = await json(upload(name!, "<script>alert(1)</script>", { type }));
      const res = await call(`/${item.slug}`, { token: null });
      expect(res.headers.get("content-disposition")).toMatch(/^attachment/);
      expect(res.headers.get("content-security-policy")).toContain("sandbox");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    });
  }

  it("keeps the owner download sandboxed too", async () => {
    const item = await json(upload("evil.html", "<script>alert(1)</script>", { type: "text/html" }));
    const res = await call(`/api/items/${item.slug}/content`);
    expect(res.headers.get("content-disposition")).toMatch(/^attachment/);
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
  });

  it("strips path tricks from file names", async () => {
    const item = await json(
      call("/api/upload", {
        method: "POST",
        body: new TextEncoder().encode("x"),
        headers: { "x-filename": encodeURIComponent('../../etc/pa"ss\r\nwd'), "content-length": "1" },
      }),
    );
    expect(item.filename).toBe('pa"sswd');
    const res = await call(`/${item.slug}`, { token: null });
    expect(res.headers.get("content-disposition")).toContain('filename="pa_sswd"');
  });

  it("answers malformed JSON with 400, not 500", async () => {
    for (const path of ["/api/uploads", "/api/links", "/api/uploads/abc/complete"]) {
      const res = await call(path, { method: "POST", body: "{not json" });
      expect(res.status, path).toBe(400);
    }
  });
});

describe("view limits under concurrency", () => {
  it("hands out a burn-after-reading paste exactly once", async () => {
    const item = await json(post("/api/pastes", { content: "only once", maxViews: 1 }));
    const results = await Promise.all(Array.from({ length: 8 }, () => call(`/${item.slug}`, { token: null })));
    const shown = await Promise.all(results.map(async (r) => r.status === 200 && (await r.text()).includes("only once")));
    expect(shown.filter(Boolean)).toHaveLength(1);
  });
});

describe("import validation", () => {
  it("rejects unsafe or malformed entries in a backup", async () => {
    const now = Date.now();
    const base = { createdAt: now, updatedAt: now, views: 0, isPrivate: false };
    const res = await json(
      post("/api/import", {
        app: "x",
        version: 1,
        exportedAt: now,
        items: [
          { ...base, slug: "imp-js", kind: "link", target: "javascript:alert(1)" },
          { ...base, slug: "imp-data", kind: "link", target: "data:text/html,<script>alert(1)</script>" },
          { ...base, slug: "imp-views", kind: "link", target: "https://ok.example/", maxViews: "lots" },
          { ...base, slug: "imp-big", kind: "paste", content: "a".repeat(1024 * 1024 + 1) },
          { ...base, slug: "imp-ok", kind: "link", target: "https://ok.example/path", note: "fine", language: "<b>" },
          null,
        ],
      }),
    );
    expect(res.imported).toBe(1);
    const reasons = Object.fromEntries(res.skipped.map((s: { slug: string; reason: string }) => [s.slug, s.reason]));
    expect(reasons["imp-js"]).toBe("invalid target");
    expect(reasons["imp-data"]).toBe("invalid target");
    expect(reasons["imp-views"]).toMatch(/maxViews/);
    expect(reasons["imp-big"]).toBe("paste is too large");
    const ok = await json(call("/api/items/imp-ok"));
    expect(ok.target).toBe("https://ok.example/path");
    expect(ok.language).toBeNull();
  });
});

describe("upload links", () => {
  it("gives the file slot back when an abandoned upload is cleaned up", async () => {
    const inbox = await json(post("/api/inboxes", { name: "one file", maxFiles: 1 }));
    const start = await call("/api/uploads", {
      method: "POST",
      token: null,
      headers: { "x-inbox-id": inbox.id },
      body: JSON.stringify({ filename: "big.bin", size: 100 * 1024 * 1024 }),
    });
    expect(start.status).toBe(201);
    const { slug } = await start.json<{ slug: string }>();
    // Abandoned: never completed. Age it past the pending TTL and run the cron.
    await env.DB.prepare("UPDATE items SET created_at = 0 WHERE slug = ?1").bind(slug).run();
    await runCleanup(env);
    const pub = await json(call(`/api/inbox/${inbox.id}`, { token: null }));
    expect(pub.remainingFiles).toBe(1);
  });
});

describe("page language", () => {
  it("follows Accept-Language, lets the cubby_lang cookie override it, and defaults to English", async () => {
    const item = await json(post("/api/links", { url: "https://example.org/", password: "pw" }));
    const zh = await (await call(`/${item.slug}`, { token: null, headers: { "accept-language": "zh-TW,zh;q=0.9,en;q=0.8" } })).text();
    expect(zh).toContain('<html lang="zh-TW">');
    expect(zh).toContain("需要密碼");
    const forced = await (await call(`/${item.slug}`, { token: null, headers: { "accept-language": "zh-TW", cookie: "cubby_lang=en" } })).text();
    expect(forced).toContain("Password required");
    const fallback = await (await call(`/${item.slug}`, { token: null, headers: { "accept-language": "fr-FR" } })).text();
    expect(fallback).toContain('<html lang="en">');
    // An unexpected cookie value can't be injected into the page.
    const odd = await (await call(`/${item.slug}`, { token: null, headers: { cookie: 'cubby_lang="><script>' } })).text();
    expect(odd).toContain('<html lang="en">');
    expect((await call("/nope-404", { token: null, headers: { "accept-language": "zh-TW" } })).status).toBe(404);
  });
});

describe("password page", () => {
  it("allows the post-unlock redirect to leave this origin (form-action covers redirects)", async () => {
    const item = await json(post("/api/links", { url: "https://example.org/", password: "pw" }));
    const csp = (await call(`/${item.slug}`, { token: null })).headers.get("content-security-policy")!;
    expect(csp).toContain("form-action 'self' https: http:");
    expect(csp).toContain("default-src 'none'");
    // Other pages keep the strict policy.
    const nf = (await call("/does-not-exist", { token: null })).headers.get("content-security-policy")!;
    expect(nf).toContain("form-action 'self';");
  });
});

describe("upload link uploads while signed in", () => {
  it("still files the upload privately under the upload link", async () => {
    const inbox = await json(post("/api/inboxes", { name: "owner test", maxFiles: 2 }));
    // The owner's own credentials are present, but the request targets the upload link.
    const res = await upload("from-owner.txt", "hi", { headers: { "x-inbox-id": inbox.id } });
    expect(res.status).toBe(201);
    expect((await json(call(`/api/inbox/${inbox.id}`, { token: null }))).remainingFiles).toBe(1);
    const list = await json(call("/api/items?inbox=1"));
    const item = list.items.find((i: { filename: string }) => i.filename === "from-owner.txt");
    expect(item.isPrivate).toBe(true);
    expect(item.inboxId).toBe(inbox.id);
  });
});

describe("import keeps protection", () => {
  it("skips an item whose password hash is unreadable instead of importing it unprotected", async () => {
    const now = Date.now();
    const res = await json(
      post("/api/import", {
        app: "x",
        version: 1,
        exportedAt: now,
        items: [{ slug: "imp-pw", kind: "link", target: "https://ok.example/", passwordHash: "plaintext!", createdAt: now, views: 0 }],
      }),
    );
    expect(res.imported).toBe(0);
    expect(res.skipped[0].reason).toBe("invalid password hash");
    expect((await call("/imp-pw", { token: null })).status).toBe(404);
  });

  it("still shows the password page after an export/import round trip", async () => {
    await post("/api/links", { url: "https://round.example/", slug: "round-pw", password: "pw" });
    const exported = await json(call("/api/export"));
    await call("/api/items/round-pw", { method: "DELETE" });
    await post("/api/import", { ...exported, items: exported.items.filter((i: { slug: string }) => i.slug === "round-pw") });
    const page = await call("/round-pw", { token: null });
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("Password required");
  });
});

describe("dashboard headers", () => {
  it("serves the dashboard and owner viewer with strict policies", async () => {
    const admin = await call("/admin/keys", { token: null });
    expect(admin.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(admin.headers.get("x-frame-options")).toBe("DENY");
    const view = await call("/admin/view/abc", { token: null });
    expect(view.headers.get("content-security-policy")).toContain("frame-ancestors 'self'");
    expect(view.headers.get("content-security-policy")).toContain("default-src 'none'");
  });
});

describe("script sources", () => {
  it("only allows scripts from the built bundle, never from uploaded files", async () => {
    for (const path of ["/admin", "/admin/view/abc"]) {
      const csp = (await call(path, { token: null })).headers.get("content-security-policy")!;
      expect(csp, path).toContain("script-src https://drop.example.com/assets/");
      expect(csp, path).not.toMatch(/script-src[^;]*'self'/);
    }
    const doc = await json(upload("x.docx", "PK"));
    const viewer = await call(`/${doc.slug}`, { token: null, headers: { "sec-fetch-dest": "document" } });
    expect(viewer.headers.get("content-security-policy")).toContain("script-src https://drop.example.com/assets/");
  });
});
