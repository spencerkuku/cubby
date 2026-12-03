import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { PART_SIZE } from "../src/shared/types";
import { runCleanup } from "../src/worker/lib/cleanup";
import { call, json, post, upload } from "./helpers";

/** Create a bundle, upload the files into it and complete it, like the dashboard does. */
async function makeBundle(files: Record<string, string>, options: Record<string, unknown> = {}) {
  const bundle = await json(post("/api/bundles", options));
  const children = [];
  for (const [name, content] of Object.entries(files)) {
    children.push(await json(upload(name, content, { query: `bundle=${bundle.slug}` })));
  }
  const res = await post(`/api/bundles/${bundle.slug}/complete`, {});
  return { res, bundle: await json(res), children };
}

const cookieOf = (res: Response, name: string) => res.headers.get("set-cookie")?.match(new RegExp(`${name}=[^;]+`))?.[0] ?? "";

describe("bundles", () => {
  it("gives several files one link that lists them", async () => {
    const { res, bundle, children } = await makeBundle({ "a.txt": "alpha", "b.txt": "bravo!" });
    expect(res.status).toBe(200);
    expect(bundle.kind).toBe("bundle");
    expect(bundle.fileCount).toBe(2);
    expect(bundle.size).toBe(11);
    expect(bundle.url).toBe(`https://drop.example.com/${bundle.slug}`);

    // Each file's URL lives under the bundle's.
    expect(children[0].url).toBe(`https://drop.example.com/${bundle.slug}/${children[0].slug}`);

    const page = await call(`/${bundle.slug}`, { token: null });
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain("a.txt");
    expect(html).toContain("b.txt");
    expect(page.headers.get("content-security-policy")).toMatch(/script-src 'nonce-/);

    const file = await call(`/${bundle.slug}/${children[1].slug}`, { token: null });
    expect(await file.text()).toBe("bravo!");
    const dl = await call(`/${bundle.slug}/${children[0].slug}?download`, { token: null });
    expect(dl.headers.get("content-disposition")).toMatch(/^attachment; filename="a.txt"/);
  });

  it("never serves a bundle's file under its own slug or another bundle", async () => {
    const one = await makeBundle({ "x.txt": "x", "y.txt": "y" }, { password: "pw" });
    const two = await makeBundle({ "z.txt": "z", "w.txt": "w" });
    expect((await call(`/${one.children[0].slug}`, { token: null })).status).toBe(404);
    expect((await call(`/${two.bundle.slug}/${one.children[0].slug}`, { token: null })).status).toBe(404);
  });

  it("lists bundles but not their files, and shows the files to the owner", async () => {
    const { bundle, children } = await makeBundle({ "c.txt": "c", "d.txt": "d" });
    const list = await json(call("/api/items?limit=200"));
    const slugs = list.items.map((i: { slug: string }) => i.slug);
    expect(slugs).toContain(bundle.slug);
    expect(slugs).not.toContain(children[0].slug);
    expect(list.items.find((i: { slug: string }) => i.slug === bundle.slug).fileCount).toBe(2);
    expect((await json(call("/api/items?kind=file&limit=200"))).items.map((i: { slug: string }) => i.slug)).toContain(bundle.slug);
    // Searching for a file's name finds its bundle.
    expect((await json(call(`/api/items?q=${encodeURIComponent("d.txt")}`))).items.map((i: { slug: string }) => i.slug)).toContain(bundle.slug);

    const detail = await json(call(`/api/items/${bundle.slug}`));
    expect(detail.files.map((f: { filename: string }) => f.filename)).toEqual(["c.txt", "d.txt"]);
    expect(await (await call(`/api/items/${children[0].slug}/content`)).text()).toBe("c");
    // Settings belong to the bundle.
    expect((await call(`/api/items/${children[0].slug}`, { method: "PATCH", body: JSON.stringify({ note: "x" }) })).status).toBe(400);
  });

  it("applies the bundle's password to its files", async () => {
    const { bundle, children } = await makeBundle({ "p.txt": "secret", "q.txt": "more" }, { password: "pw" });
    expect(await (await call(`/${bundle.slug}`, { token: null })).text()).toContain("Password required");
    expect(await (await call(`/${bundle.slug}/${children[0].slug}`, { token: null })).text()).toContain("Password required");

    const unlock = await call(`/${bundle.slug}/unlock`, {
      method: "POST",
      token: null,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "password=pw",
    });
    expect(unlock.status).toBe(303);
    const cookie = cookieOf(unlock, "cubby_unlock");
    expect(await (await call(`/${bundle.slug}/${children[0].slug}`, { token: null, headers: { cookie } })).text()).toBe("secret");
  });

  it("keeps private and expired bundles' files hidden", async () => {
    const hidden = await makeBundle({ "h.txt": "h", "i.txt": "i" }, { private: true });
    expect((await call(`/${hidden.bundle.slug}`, { token: null })).status).toBe(404);
    expect((await call(`/${hidden.bundle.slug}/${hidden.children[0].slug}`, { token: null })).status).toBe(404);

    const old = await makeBundle({ "o.txt": "o", "l.txt": "l" }, { expiresIn: 60 });
    await env.DB.prepare("UPDATE items SET expires_at = 1 WHERE slug = ?1").bind(old.bundle.slug).run();
    expect((await call(`/${old.bundle.slug}/${old.children[0].slug}`, { token: null })).status).toBe(410);
  });

  it("burn after reading: one page view, then the files stay downloadable for that visitor only", async () => {
    const { bundle, children } = await makeBundle({ "e.txt": "eee", "f.txt": "fff" }, { maxViews: 1 });
    const fileUrl = `/${bundle.slug}/${children[0].slug}`;

    // Opening a file without having opened the page sends you to the page.
    expect((await call(fileUrl, { token: null })).status).toBe(303);
    // Link-preview bots don't use the view.
    expect((await call(`/${bundle.slug}`, { token: null, headers: { "user-agent": "Slackbot-LinkExpanding 1.0" } })).status).toBe(200);

    const page = await call(`/${bundle.slug}`, { token: null });
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("disappear after viewing");
    const cookie = cookieOf(page, "cubby_grant");
    expect(cookie).not.toBe("");
    expect(await (await call(fileUrl, { token: null, headers: { cookie } })).text()).toBe("eee");
    expect(await (await call(`/${bundle.slug}/${children[1].slug}`, { token: null, headers: { cookie } })).text()).toBe("fff");

    // Everyone else: gone.
    expect((await call(`/${bundle.slug}`, { token: null })).status).toBe(410);
    expect((await call(fileUrl, { token: null })).status).toBe(410);

    // It expires after the grant period, and cleanup then removes everything.
    const row = await env.DB.prepare("SELECT expires_at FROM items WHERE slug = ?1").bind(bundle.slug).first<{ expires_at: number }>();
    expect(row!.expires_at).toBeGreaterThan(Date.now());
    await runCleanup(env);
    expect(await env.BUCKET.head(`files/${children[0].slug}`)).not.toBeNull();
    await runCleanup(env, row!.expires_at + 1);
    expect(await env.BUCKET.head(`files/${children[0].slug}`)).toBeNull();
    expect((await call(`/api/items/${children[0].slug}`)).status).toBe(404);
  });

  it("deletes its files and their objects with the bundle", async () => {
    const { bundle, children } = await makeBundle({ "g.txt": "g", "k.txt": "k" });
    expect((await call(`/api/items/${bundle.slug}`, { method: "DELETE" })).status).toBe(204);
    for (const child of children) {
      expect(await env.BUCKET.head(`files/${child.slug}`)).toBeNull();
      expect((await call(`/api/items/${child.slug}`)).status).toBe(404);
    }
  });

  it("supports a custom slug and multipart files", async () => {
    const bundle = await json(post("/api/bundles", { slug: "trip-photos" }));
    expect(bundle.slug).toBe("trip-photos");
    const size = PART_SIZE + 10;
    const start = await json(post("/api/uploads", { filename: "big.bin", size, bundle: bundle.slug }));
    const parts = [];
    for (let n = 1; n <= 2; n++) {
      const len = n === 1 ? PART_SIZE : 10;
      const res = await call(`/api/uploads/${start.slug}/${n}?uploadId=${encodeURIComponent(start.uploadId)}`, {
        method: "PUT",
        body: new Uint8Array(len),
        headers: { "content-length": String(len) },
      });
      parts.push(await json(res));
    }
    await post(`/api/uploads/${start.slug}/complete`, { uploadId: start.uploadId, parts });
    await upload("small.txt", "s", { query: `bundle=${bundle.slug}` });
    const done = await json(post(`/api/bundles/${bundle.slug}/complete`, {}));
    expect(done.fileCount).toBe(2);
    expect(done.size).toBe(size + 1);
  });

  it("drops a bundle whose files all failed, and refuses files for unknown bundles", async () => {
    const bundle = await json(post("/api/bundles", {}));
    const res = await post(`/api/bundles/${bundle.slug}/complete`, {});
    expect(res.status).toBe(400);
    expect((await call(`/api/items/${bundle.slug}`)).status).toBe(404);

    expect((await upload("n.txt", "n", { query: "bundle=nope404" })).status).toBe(404);
    // A completed bundle takes no more files.
    const { bundle: done } = await makeBundle({ "r.txt": "r", "s.txt": "s" });
    expect((await upload("t.txt", "t", { query: `bundle=${done.slug}` })).status).toBe(404);
  });

  it("cleans up a bundle that was never completed", async () => {
    const bundle = await json(post("/api/bundles", {}));
    const child = await json(upload("u.txt", "u", { query: `bundle=${bundle.slug}` }));
    await runCleanup(env, Date.now() + 25 * 3600 * 1000);
    expect((await call(`/api/items/${bundle.slug}`)).status).toBe(404);
    expect(await env.BUCKET.head(`files/${child.slug}`)).toBeNull();
  });

  it("round-trips through export and import with its protection", async () => {
    const { bundle, children } = await makeBundle({ "v.txt": "v", "x2.txt": "x" }, { password: "pw" });
    const exported = await json(call("/api/export"));
    await env.DB.prepare("DELETE FROM items WHERE slug = ?1 OR bundle_slug = ?1").bind(bundle.slug).run();

    // A file whose bundle isn't in the file is never imported on its own.
    const orphan = { ...exported, items: exported.items.filter((i: { slug: string }) => i.slug !== bundle.slug) };
    const skipped = await json(post("/api/import", orphan));
    expect(skipped.skipped.map((s: { slug: string }) => s.slug)).toContain(children[0].slug);
    expect((await call(`/${children[0].slug}`, { token: null })).status).toBe(404);

    await json(post("/api/import", exported));
    const restored = await json(call(`/api/items/${bundle.slug}`));
    expect(restored.hasPassword).toBe(true);
    expect(restored.files).toHaveLength(2);
    expect((await call(`/${children[0].slug}`, { token: null })).status).toBe(404);
  });
});
