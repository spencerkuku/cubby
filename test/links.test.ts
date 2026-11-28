import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { ADMIN, call, eventually, json, post } from "./helpers";

describe("auth", () => {
  it("rejects missing and wrong tokens", async () => {
    expect((await call("/api/items", { token: null })).status).toBe(401);
    expect((await call("/api/items", { token: "nope-nope-nope-nope" })).status).toBe(401);
    expect((await call("/api/items")).status).toBe(200);
  });

  it("logs in with a session cookie and requires the CSRF header for writes", async () => {
    const login = await post("/api/session", { token: ADMIN }, null);
    expect(login.status).toBe(200);
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    expect(login.headers.get("set-cookie")).toMatch(/HttpOnly/i);

    expect((await call("/api/items", { token: null, headers: { cookie } })).status).toBe(200);
    const noCsrf = await call("/api/links", { method: "POST", token: null, headers: { cookie }, body: JSON.stringify({ url: "https://a.com" }) });
    expect(noCsrf.status).toBe(403);
    const withCsrf = await call("/api/links", {
      method: "POST",
      token: null,
      headers: { cookie, "x-requested-with": "fetch" },
      body: JSON.stringify({ url: "https://a.com" }),
    });
    expect(withCsrf.status).toBe(201);
  });

  it("rejects a wrong login token", async () => {
    expect((await post("/api/session", { token: "wrong" }, null)).status).toBe(401);
  });
});

describe("links", () => {
  it("creates a link and redirects to it, counting the visit", async () => {
    const item = await json(post("/api/links", { url: "https://example.org/some/page?x=1" }));
    expect(item.kind).toBe("link");
    expect(item.url).toBe(`https://drop.example.com/${item.slug}`);
    expect(item.slug).toMatch(/^[A-Za-z0-9]{6}$/);

    const res = await call(`/${item.slug}`, { token: null });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://example.org/some/page?x=1");

    const after = await eventually(() => json(call(`/api/items/${item.slug}`)), (v) => v.views === 1);
    expect(after.views).toBe(1);
    const stats = await eventually(() => json(call(`/api/items/${item.slug}/stats`)), (v) => v.total === 1);
    expect(stats.total).toBe(1);
    expect(stats.devices[0].value).toBe("unknown");
  });

  it("supports custom slugs and rejects duplicates and reserved words", async () => {
    expect((await post("/api/links", { url: "https://a.com", slug: "my-link" })).status).toBe(201);
    expect((await post("/api/links", { url: "https://b.com", slug: "my-link" })).status).toBe(409);
    expect((await post("/api/links", { url: "https://b.com", slug: "admin" })).status).toBe(400);
    expect((await post("/api/links", { url: "https://b.com", slug: "bad slug!" })).status).toBe(400);
  });

  it("only accepts http(s) targets that are not this host", async () => {
    for (const url of ["javascript:alert(1)", "data:text/html,hi", "ftp://x.com", "not a url", "https://drop.example.com/abc"]) {
      expect((await post("/api/links", { url })).status, url).toBe(400);
    }
  });

  it("edits the target without changing the slug", async () => {
    const item = await json(post("/api/links", { url: "https://old.example" }));
    const res = await call(`/api/items/${item.slug}`, { method: "PATCH", body: JSON.stringify({ target: "https://new.example/" }) });
    expect(res.status).toBe(200);
    expect((await call(`/${item.slug}`, { token: null })).headers.get("location")).toBe("https://new.example/");
  });

  it("returns 404 for unknown slugs", async () => {
    expect((await call("/doesnotexist", { token: null })).status).toBe(404);
  });

  it("password-protects a link", async () => {
    const item = await json(post("/api/links", { url: "https://secret.example/", password: "hunter2" }));
    expect(item.hasPassword).toBe(true);

    const gate = await call(`/${item.slug}`, { token: null });
    expect(gate.status).toBe(200);
    expect(await gate.text()).toContain("Password required");

    const form = (pw: string) =>
      call(`/${item.slug}/unlock`, {
        method: "POST",
        token: null,
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: `password=${encodeURIComponent(pw)}`,
      });
    expect((await form("wrong")).status).toBe(401);

    const ok = await form("hunter2");
    expect(ok.status).toBe(303);
    const cookie = ok.headers.get("set-cookie")!.split(";")[0]!;
    const res = await call(`/${item.slug}`, { token: null, headers: { cookie } });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://secret.example/");

    // Changing the password revokes existing unlock cookies.
    await call(`/api/items/${item.slug}`, { method: "PATCH", body: JSON.stringify({ password: "new-pass" }) });
    expect((await call(`/${item.slug}`, { token: null, headers: { cookie } })).status).toBe(200);
  });

  it("burns after the view limit and ignores link-preview bots", async () => {
    const item = await json(post("/api/links", { url: "https://once.example/", maxViews: 1 }));
    const bot = await call(`/${item.slug}`, { token: null, headers: { "user-agent": "Slackbot-LinkExpanding 1.0" } });
    expect(bot.status).toBe(200);
    expect((await call(`/${item.slug}`, { token: null })).status).toBe(302);
    // 410 while the row still exists, 404 once it has been purged.
    expect([404, 410]).toContain((await call(`/${item.slug}`, { token: null })).status);
    await eventually(() => call(`/api/items/${item.slug}`).then((r) => r.status), (s) => s === 404);
  });

  it("never gives a view-limited link away without counting it", async () => {
    const item = await json(post("/api/links", { url: "https://limited.example/", maxViews: 2 }));
    const head = await call(`/${item.slug}`, { method: "HEAD", token: null });
    expect(head.headers.get("location")).toBeNull();
    const ranged = await call(`/${item.slug}`, { token: null, headers: { range: "bytes=1-" } });
    expect(ranged.status).toBe(302);
    expect((await json(call(`/api/items/${item.slug}`))).views).toBe(1);
  });

  it("hides expired and private items", async () => {
    const item = await json(post("/api/links", { url: "https://exp.example/", expiresIn: 3600 }));
    await env.DB.prepare("UPDATE items SET expires_at = ?1 WHERE slug = ?2").bind(Date.now() - 1, item.slug).run();
    expect((await call(`/${item.slug}`, { token: null })).status).toBe(410);

    const priv = await json(post("/api/links", { url: "https://priv.example/", private: true }));
    expect((await call(`/${priv.slug}`, { token: null })).status).toBe(404);
  });

  it("validates options", async () => {
    expect((await post("/api/links", { url: "https://a.com", maxViews: -1 })).status).toBe(400);
    expect((await post("/api/links", { url: "https://a.com", expiresAt: Date.now() - 1000 })).status).toBe(400);
  });
});

describe("api keys", () => {
  it("upload-scoped keys can create but not manage", async () => {
    const key = await json(post("/api/keys", { name: "sharex", scope: "upload" }));
    expect(key.token).toMatch(/^cubby_/);

    expect((await post("/api/links", { url: "https://k.example/" }, key.token)).status).toBe(201);
    expect((await call("/api/items", { token: key.token })).status).toBe(403);
    expect((await call("/api/keys", { token: key.token })).status).toBe(403);

    const list = await json(call("/api/keys"));
    expect(list.some((k: { id: string; token?: string }) => k.id === key.id && !k.token)).toBe(true);

    await call(`/api/keys/${key.id}`, { method: "DELETE" });
    expect((await post("/api/links", { url: "https://k.example/" }, key.token)).status).toBe(401);
  });

  it("full-scope keys can list but not manage keys", async () => {
    const key = await json(post("/api/keys", { name: "cli", scope: "full" }));
    expect((await call("/api/items", { token: key.token })).status).toBe(200);
    expect((await call("/api/keys", { token: key.token })).status).toBe(403);
  });
});

describe("pastes", () => {
  it("renders escaped HTML and serves raw text", async () => {
    const item = await json(post("/api/pastes", { content: "<script>alert(1)</script>\nconst a = 1;", language: "js", title: "demo.js" }));
    expect(item.kind).toBe("paste");
    const page = await call(`/${item.slug}`, { token: null });
    const body = await page.text();
    expect(body).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(body).not.toContain("<script>alert(1)</script>");
    expect(page.headers.get("content-security-policy")).toContain("default-src 'none'");

    const raw = await call(`/${item.slug}/raw`, { token: null });
    expect(raw.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await raw.text()).toBe("<script>alert(1)</script>\nconst a = 1;");
  });

  it("rejects empty pastes", async () => {
    expect((await post("/api/pastes", { content: "" })).status).toBe(400);
  });
});

describe("unicode slugs", () => {
  it("accepts Traditional Chinese slugs and serves them via percent-encoded URLs", async () => {
    const res = await post("/api/links", { url: "https://example.org/zh", slug: "我的連結" });
    expect(res.status).toBe(201);
    const item = await res.json<{ slug: string; url: string }>();
    expect(item.slug).toBe("我的連結");
    expect(item.url).toBe(`https://drop.example.com/${encodeURIComponent("我的連結")}`);
    const visit = await call(`/${encodeURIComponent("我的連結")}`, { token: null });
    expect(visit.status).toBe(302);
    expect(visit.headers.get("location")).toBe("https://example.org/zh");
    // Management API by encoded slug.
    expect((await call(`/api/items/${encodeURIComponent("我的連結")}`)).status).toBe(200);
  });

  it("mixes scripts, digits, dash and underscore, and normalises to NFC", async () => {
    expect((await post("/api/links", { url: "https://example.org/", slug: "2026-年會_photos" })).status).toBe(201);
    // "é" typed as e + combining accent equals the precomposed form.
    const decomposed = "café";
    expect((await post("/api/links", { url: "https://example.org/", slug: decomposed })).status).toBe(201);
    expect((await call(`/${encodeURIComponent("café")}`, { token: null })).status).toBe(302);
    expect((await post("/api/links", { url: "https://example.org/", slug: "café" })).status).toBe(409);
  });

  it("rejects spaces, punctuation, invisible characters and over-long slugs", async () => {
    for (const slug of ["有 空格", "斜線/不行", "零寬​字元", "表情😀", "-開頭", "字".repeat(65), "<script>"]) {
      expect((await post("/api/links", { url: "https://example.org/", slug })).status, slug).toBe(400);
    }
    expect((await post("/api/links", { url: "https://example.org/", slug: "字".repeat(64) })).status).toBe(201);
  });

  it("password-protects a Chinese slug end to end", async () => {
    await post("/api/links", { url: "https://example.org/secret", slug: "秘密", password: "pw" });
    const enc = encodeURIComponent("秘密");
    const gate = await (await call(`/${enc}`, { token: null })).text();
    expect(gate).toContain(`action="/${enc}/unlock"`);
    const ok = await call(`/${enc}/unlock`, {
      method: "POST",
      token: null,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "password=pw",
    });
    expect(ok.status).toBe(303);
    expect(ok.headers.get("location")).toBe(`/${enc}`);
    expect(ok.headers.get("set-cookie")).toContain(`Path=/${enc}`);
    const cookie = ok.headers.get("set-cookie")!.split(";")[0]!;
    const visit = await call(`/${enc}`, { token: null, headers: { cookie } });
    expect(visit.status).toBe(302);
  });
});
