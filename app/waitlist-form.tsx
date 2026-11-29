// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 소개 페이지의 출시 알림 신청·취소 양식. 서버 쪽은 lib/waitlist.ts. 문장은 소개 페이지의 언어별 문장(lib/copy/)에서 받는다.
 */
"use client";

import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { Link } from "@astryxdesign/core/Link";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import { useState } from "react";
import type { WaitlistCopy } from "@/lib/copy/landing.ko";
import { DEFAULT_LOCALE, fill, type Locale } from "@/lib/i18n";

type State = "idle" | "sending" | "joined" | "left";

/** 정식 출시 알림 신청. 이메일은 출시 안내에만 쓰고, 언제든 취소(삭제)할 수 있다. */
export function WaitlistForm({ locale, t }: { locale: Locale; t: WaitlistCopy }) {
  const [email, setEmail] = useState("");
  const [org, setOrg] = useState("");
  const [use, setUse] = useState("");
  const [website, setWebsite] = useState(""); // 사람에게는 보이지 않는 칸 (자동 프로그램 거르기)
  const [consent, setConsent] = useState(false);
  const [state, setState] = useState<State>("idle");
  const [err, setErr] = useState("");

  async function send(method: "POST" | "DELETE") {
    setErr("");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) return setErr(t.errEmail);
    if (method === "POST" && !consent) return setErr(t.errConsent);
    setState("sending");
    try {
      const res = await fetch("/api/waitlist", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, org, use, consent, website }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        // 서버가 주는 이유는 한국어다. 다른 언어에서는 이 화면의 문장으로 바꿔 알린다.
        setErr(locale === DEFAULT_LOCALE ? body.error || t.errFailed : res.status === 400 ? t.errEmail : t.errFailed);
        return setState("idle");
      }
      setState(method === "POST" ? "joined" : "left");
    } catch {
      setErr(t.errNetwork);
      setState("idle");
    }
  }

  if (state === "joined") {
    return (
      <VStack gap={3} data-testid="waitlist-done">
        <Banner status="success" title={t.joinedTitle} description={fill(t.joinedBody, { email: email.trim() })} />
        <Button label={t.cancelJoined} variant="ghost" onClick={() => send("DELETE")} />
      </VStack>
    );
  }
  if (state === "left") {
    return <Banner status="info" title={t.leftTitle} description={t.leftBody} />;
  }
  return (
    <VStack as="form" gap={3} onSubmit={(e: React.FormEvent) => { e.preventDefault(); send("POST"); }}>
      {err ? <Banner status="error" title={err} /> : null}
      <TextInput id="wl-email" type="email" label={t.email} value={email} placeholder="name@example.com" autoComplete="email" onChange={setEmail} />
      <TextInput id="wl-org" label={t.org} value={org} placeholder={t.orgPlaceholder} onChange={setOrg} />
      <TextInput id="wl-use" label={t.use} value={use} placeholder={t.usePlaceholder} onChange={setUse} />
      <input type="text" name="website" value={website} onChange={(e) => setWebsite(e.target.value)} tabIndex={-1} autoComplete="off" aria-hidden="true" className="hp" />
      <CheckboxInput id="wl-consent" label={t.consent} value={consent} onChange={setConsent} />
      <Text type="supporting" color="secondary" display="block">
        {t.privacy[0]}<Link href="/privacy" type="supporting">{t.privacy[1]}</Link>{t.privacy[2]}
      </Text>
      <Button type="submit" label={state === "sending" ? t.sending : t.submit} variant="primary" size="lg" isDisabled={state === "sending"} />
      <Button label={t.cancel} variant="ghost" isDisabled={state === "sending"} onClick={() => send("DELETE")} />
    </VStack>
  );
}
