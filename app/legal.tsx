// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 개인정보 처리방침(/privacy)과 이용약관(/terms)이 함께 쓰는 틀, 그리고 모든 화면 하단에 넣는 두 문서의 링크.
 * 문서 내용은 각 페이지 파일에 있다. 내용을 고치면 EFFECTIVE(시행일)도 함께 고친다.
 */
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Link } from "@astryxdesign/core/Link";
import { List, ListItem } from "@astryxdesign/core/List";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";

/** 두 문서의 시행일 */
export const EFFECTIVE = "2026년 11월 28일";
/** 문의 받을 이메일. 비어 있으면 소스 저장소(있다면)로 안내한다. */
export const CONTACT_EMAIL = process.env.NEXT_PUBLIC_CONTACT_EMAIL || "";
const SOURCE_URL = process.env.NEXT_PUBLIC_SOURCE_URL || "";

/** 화면 하단의 개인정보 처리방침·이용약관 링크. 인쇄물에는 넣지 않는다. */
export function LegalLinks() {
  return (
    <HStack as="footer" className="noprint" gap={3} justify="center" wrap="wrap" paddingInline={4} paddingBlock={4} data-testid="legal-links">
      <Link href="/privacy" type="supporting" color="secondary">개인정보 처리방침</Link>
      <Link href="/terms" type="supporting" color="secondary">이용약관</Link>
    </HStack>
  );
}

/** 문단 */
export function P({ children }: { children: React.ReactNode }) {
  return <Text display="block">{children}</Text>;
}
/** 덧붙이는 작은 글 */
export function Note({ children }: { children: React.ReactNode }) {
  return <Text type="supporting" color="secondary" display="block">{children}</Text>;
}
/** 점 목록. 긴 문장이 잘리지 않도록 글을 통째로 넣는다. */
export function Items({ items, ordered }: { items: React.ReactNode[]; ordered?: boolean }) {
  return (
    <List listStyle={ordered ? "decimal" : "disc"} density="compact">
      {items.map((it, i) => <ListItem key={i} align="first-line" label={<Text display="block">{it}</Text>} />)}
    </List>
  );
}
/** 번호가 붙은 조항 하나 */
export function Clause({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <VStack as="section" id={id} gap={2}>
      <Heading level={2}>{title}</Heading>
      {children}
    </VStack>
  );
}
/** 문의처 안내. 이메일이 정해져 있으면 이메일을, 없으면 소스 저장소를 알려 준다. */
export function Contact() {
  if (CONTACT_EMAIL) return <P>문의: <Link href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</Link></P>;
  if (SOURCE_URL) return <P>문의: <Link href={SOURCE_URL} isExternalLink>소스 저장소</Link>의 이슈로 남겨 주세요. 개인정보가 담긴 내용은 이슈에 적지 말아 주세요.</P>;
  return <P>문의 창구는 준비하고 있습니다. 정해지면 이 자리에 올리겠습니다.</P>;
}

/** 문서 페이지의 틀: 머리말, 시행일, 본문, 다른 문서로 가는 길 */
export function LegalDoc({ title, lead, other, children }: { title: string; lead: string; other: { label: string; href: string }; children: React.ReactNode }) {
  return (
    <VStack as="main" className="app" gap={0} maxWidth={900}>
      <HStack as="header" className="app-bar" justify="between" align="center" paddingInline={4} paddingBlock={3} gap={2}>
        <Heading level={1}>{title}</Heading>
        <Button label="열린영수증 열기" size="sm" href="/app" />
      </HStack>
      <VStack gap={6} padding={4} className="grow">
        <VStack gap={2}>
          <P>{lead}</P>
          <Note>시행일: {EFFECTIVE}</Note>
        </VStack>
        {children}
        <HStack gap={2} wrap="wrap" className="noprint">
          <Button label={other.label} href={other.href} />
          <Button label="소개 페이지로" variant="ghost" href="/" />
        </HStack>
      </VStack>
      <LegalLinks />
    </VStack>
  );
}
