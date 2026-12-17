import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { onRequest } from "../../functions/_middleware.js";

const read = file => readFileSync(new URL("../../public/" + file, import.meta.url), "utf8");
const routes = JSON.parse(read("_routes.json")).include;
const host = "maplemvpcalculator.com";

it("redirects www document requests, preserving the path and query without routing assets or backup", () => {
  for (const path of ["/", "/guide", "/privacy", "/terms", "/legal-notice"]) {
    expect(routes).toContain(path);
    const request = new Request("https://www." + host + path + "?a=b%20c&d=2");
    const result = onRequest({ request });
    expect(result.status).toBe(301);
    expect(result.headers.get("location")).toBe(request.url.replace("www.", ""));
  }
  for (const domain of [host, "preview.pages.dev"]) {
    expect(onRequest({ request: new Request("https://" + domain), next: () => "static" })).toBe("static");
  }
  expect(routes).not.toContain("/www-backup");
  expect(routes.some(path => path.includes("*"))).toBe(false);
});

it("keeps the linked example crawlable and marks only historical documents noindex", () => {
  expect(read("guide.html")).toContain('id="efficiency" open');
  for (const name of routes.filter(p => p !== "/")) {
    const html = read(name.slice(1) + ".html");
    if (name.endsWith("-20261213")) {
      expect(html).toContain("noindex");
    } else {
      expect(html).not.toContain("noindex");
      expect(html).toContain('rel="canonical" href="https://' + host + name + '"');
    }
  }
});
