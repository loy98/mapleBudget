import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { expect, it } from "vitest";

const read = name => readFileSync(new URL("../../public/" + name, import.meta.url), "utf8");
const parse = name => new JSDOM(read(name + ".html")).window.document;

it("현행·시행 예정 방침이 동일한 외부 처리 내역과 문의 방법을 안내한다", () => {
  const sections = ["privacy", "privacy-20270113"].map(name => {
    const doc = parse(name);
    // 제3자 제공은 현행 방침에서 별도 절이다. 공통인 외부 서비스별 안내부터 비교한다.
    const firstProvider = doc.querySelector("#transfer ~ h3");
    const section = [];
    for (let node = firstProvider; node && node.tagName !== "H2"; node = node.nextElementSibling) {
      section.push(node.outerHTML);
    }
    for (const link of doc.querySelectorAll('a[href^="#"]')) {
      expect(doc.getElementById(link.hash.slice(1))).toBeTruthy();
    }
    expect(doc.querySelector("#analytics-settings")).toBeTruthy();
    expect(doc.querySelector('a[href="mailto:yesfine13@gmail.com"]')).toBeTruthy();
    expect(doc.body.textContent).not.toMatch(/메일로 회신을 원하면|답변 발송 시 회신 이메일/);
    return section.join("");
  });
  expect(sections[0]).toBe(sections[1]);
  for (const detail of ["일시 중단", "Supabase Pte. Ltd.", "Cloudflare", "Gmail", "Resend", "도쿄"]) {
    expect(sections[0]).toContain(detail);
  }
  expect(parse("legal-notice").body.textContent).toContain("답변 메일 발송을 일시 중단");
});

it("외부 아이콘 서버를 이미지 로딩 허용 목록에서 제외한다", () => {
  const headers = read("_headers");
  expect(headers).toContain("feedback-attachments/");
  expect(headers).not.toContain("maplestory.io");
});
