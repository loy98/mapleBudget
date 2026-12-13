import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import { IconView } from "./ui.jsx";
import ItemEditModal from "./ItemEditModal.jsx";

describe("IconView — 외부 이미지 요청 중단", () => {
  it.each(["https://maplestory.io/api/icon.png", "https://cdn.maplestory.io/api/icon.png"])(
    "기존 주소 %s는 외부 요청 없이 대체 이모지로 표시한다", (icon) => {
      const html = renderToString(<IconView icon={icon} />);
      expect(html).toContain("📦");
      expect(html).toContain("외부 이미지");
      expect(html).not.toContain("<img");
      expect(html).not.toContain(icon);
    },
  );

  it("기본 아이템 수정 시 주소 원문은 입력칸에 유지하고 미리보기에만 대체 이모지를 쓴다", () => {
    const icon = "https://maplestory.io/api/icon.png";
    const html = renderToString(<ItemEditModal item={{ name: "테스트", icon }} />);
    expect(html).toContain(`value="${icon}"`);
    expect(html).toContain("📦");
    expect(html).not.toContain("<img");
    expect(html).not.toMatch(/placeholder="[^"]*(URL|https)/);
  });

  it("비신뢰 호스트는 아무것도 렌더하지 않는다 (URL 문자열조차 노출하지 않는다)", () => {
    expect(renderToString(<IconView icon="https://evil.com/pixel.gif" />)).toBe("");
    expect(renderToString(<IconView icon="https://evil-maplestory.io/x.png" />)).toBe("");
    expect(renderToString(<IconView icon="http://maplestory.io/a.png" />)).toBe(""); // https 만
    expect(renderToString(<IconView icon="//maplestory.io/a.png" />)).toBe("");
  });

  it("스킴 우회를 렌더하지 않는다", () => {
    expect(renderToString(<IconView icon="javascript:alert(1)" />)).toBe("");
    expect(renderToString(<IconView icon="data:image/svg+xml,<svg/>" />)).toBe("");
  });

  // Codex: 공백 하나만 붙여도 스킴 판정을 빠져나가 URL 문자열이 화면에 그대로 찍혔다.
  it("앞뒤 공백·개행이 붙은 URL 도 URL 로 본다", () => {
    expect(renderToString(<IconView icon=" https://evil.com/pixel.gif" />)).toBe("");
    expect(renderToString(<IconView icon={"\njavascript:alert(1)"} />)).toBe("");
    expect(renderToString(<IconView icon="  https://maplestory.io/a.png  " />)).toContain("📦");
    expect(renderToString(<IconView icon="   " />)).toBe("");
  });

  it("이모지는 그대로 보여준다", () => {
    expect(renderToString(<IconView icon="🫐" />)).toContain("🫐");
  });

  it("malformed 아이콘(객체·숫자)은 크래시 없이 무시한다", () => {
    expect(renderToString(<IconView icon={{}} />)).toBe("");
    expect(renderToString(<IconView icon={3} />)).toBe("");
    expect(renderToString(<IconView icon="" />)).toBe("");
  });
});
