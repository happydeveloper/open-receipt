// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 소개 페이지의 화면 (/, /en). 취지, 실제 화면으로 보는 사용법, 기술 구조, 출시 알림 신청.
 * 문장은 언어별로 lib/copy/landing.<언어>.ts에 있고, 주소별 페이지(app/page.tsx, app/en/page.tsx)가 골라 넘긴다.
 * 화면 사진(public/landing/)은 e2e/landing-shots.spec.ts가 실제 앱을 캡처해 만든다.
 * 배치는 app/landing.css에 있다. 앱 화면(/app)과 달리 이 페이지는 Astryx 부품 대신 직접 짠 배치를 쓴다.
 */
"use client";

import { Button } from "@astryxdesign/core/Button";
import { useEffect } from "react";
import type { LandingCopy } from "@/lib/copy/landing.ko";
import evalReport from "@/lib/eval-report.json";
import routingReport from "@/lib/routing-report.json";
import { fill, localePath, type Locale } from "@/lib/i18n";
import "./landing.css";
import { LangSwitch, useHtmlLang } from "./lang-switch";
import { SystemMap } from "./system-map";
import { WaitlistForm } from "./waitlist-form";

// 소스 저장소 주소. 비어 있으면 "소스 코드 받기" 버튼 대신 "공개 준비 중"으로 안내한다.
const SOURCE_URL = process.env.NEXT_PUBLIC_SOURCE_URL || "https://github.com/happydeveloper/open-receipt";

function Phone({ src, alt }: { src: string; alt: string }) {
  return (
    <div className="lp-phone">
      {/* 실제 앱 화면을 브라우저에서 캡처한 사진 */}
      <img src={`/landing/${src}.png`} alt={alt} width={780} height={1560} loading="lazy" />
    </div>
  );
}

/** "굵은 말: 설명" 목록. 굵은 말이 비어 있으면 설명만 적는다. */
function Pairs({ items }: { items: [string, string][] }) {
  return <>{items.map(([b, text]) => <li key={b + text}>{b ? <><b>{b}</b>: </> : null}{text}</li>)}</>;
}
/** 네모 칸이 이어지는 흐름 그림 */
function Flow({ items, testId }: { items: [string, string][]; testId?: string }) {
  return <ol className="lp-flow" data-testid={testId}>{items.map(([b, text]) => <li key={b}><b>{b}</b><span>{text}</span></li>)}</ol>;
}
function Cards({ items }: { items: [string, string][] }) {
  return <div className="lp-grid3">{items.map(([h, p]) => <div className="lp-card" key={h}><h3>{h}</h3><p>{p}</p></div>)}</div>;
}

/** 에이전트 평가 결과. 숫자는 lib/eval-report.json에서 온다 (evals/run.ts가 평가할 때마다 적는다). */
function EvalSection({ locale, t }: { locale: Locale; t: LandingCopy["evals"] }) {
  const history = evalReport.history;
  const now = history[history.length - 1];
  if (!now) return null;
  const r = now.rubric;
  const pairOf = (k: string): [number, number] => {
    const v = (r as Record<string, unknown>)[k];
    return Array.isArray(v) ? [Number(v[0]), Number(v[1])] : [Number(v), now.cases];
  };
  const [touched, fields] = r.humanTouches;
  return (
    <section id="eval" data-testid="eval">
      <div className="lp-wrap">
        <div className="lp-head">
          <p className="lp-eyebrow">{t.eyebrow}</p>
          <h2>{t.title}</h2>
          <p className="lp-sub">{t.sub}</p>
        </div>
        <div className="lp-grid3" data-testid="eval-scores">
          {(["total", "intent", "tools"] as const).map((k) => (
            <div className="lp-card" key={k}><p>{t.scoreLabels[k]}</p><b className="lp-score">{now[k]}</b></div>
          ))}
        </div>
        <p className="lp-note" style={{ marginTop: "var(--spacing-3)" }}>{fill(t.latest, { date: now.date, cases: now.cases, model: now.model })}</p>
        <div className="lp-head" style={{ marginTop: "var(--spacing-10)" }}>
          <h3>{t.frameworkTitle}</h3>
        </div>
        <ul className="lp-list"><Pairs items={t.framework} /></ul>
        <div className="lp-head" style={{ marginTop: "var(--spacing-10)" }}>
          <h3>{t.devTitle}</h3>
          <p className="lp-sub">{t.devSub}</p>
        </div>
        <Flow items={t.devFlow} testId="eval-dev" />
        <h3 style={{ marginTop: "var(--spacing-10)", marginBottom: "var(--spacing-3)" }}>{t.rubricTitle}</h3>
        <div className="lp-table-wrap">
          <table className="lp-table" data-testid="eval-rubric">
            <thead><tr>{t.rubricHead.map((h) => <th key={h}>{h}</th>)}</tr></thead>
            <tbody>
              {Object.entries(t.rubric).map(([k, [axis, what, result]]) => {
                const [a, b] = pairOf(k);
                return <tr key={k}><th>{axis}</th><td>{what}</td><td>{fill(result, { a, b })}</td></tr>;
              })}
            </tbody>
          </table>
        </div>
        <p className="lp-sub" style={{ marginTop: "var(--spacing-4)" }}>{fill(t.effort, { a: touched, b: fields, calls: r.modelCalls, seconds: r.seconds })}</p>
        <h3 style={{ marginTop: "var(--spacing-10)", marginBottom: "var(--spacing-3)" }}>{t.historyTitle}</h3>
        <div className="lp-table-wrap">
          <table className="lp-table" data-testid="eval-history">
            <thead><tr>{t.historyHead.map((h) => <th key={h}>{h}</th>)}</tr></thead>
            <tbody>
              {[...history].reverse().map((h) => (
                <tr key={h.date + h.note}><th>{h.date}</th><td>{locale === "ko" ? h.note : h.noteEn}</td><td>{h.total}</td><td>{h.intent}</td><td>{h.tools}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <h3 style={{ marginTop: "var(--spacing-10)", marginBottom: "var(--spacing-3)" }}>{t.limitsTitle}</h3>
        <ul className="lp-list">{t.limits.map((x) => <li key={x}>{x}</li>)}</ul>
      </div>
    </section>
  );
}

/** Liner API의 무엇을 쓰는지와, 라우팅 우선순위를 어떻게 쟀는지. 값은 lib/routing-report.json(evals/routing.ts의 결과를 간추린 것)에서 온다. */
function LinerSection({ t }: { t: LandingCopy["liner"] }) {
  const history = evalReport.history;
  const now = history[history.length - 1], before = history[history.length - 2];
  const money = ([lo, hi]: number[]) => (lo === hi ? `$${lo.toFixed(4)}` : `$${lo.toFixed(4)}~${hi.toFixed(4)}`);
  return (
    <section id="liner" className="lp-tint" data-testid="liner">
      <div className="lp-wrap">
        <div className="lp-head">
          <p className="lp-eyebrow">{t.eyebrow}</p>
          <h2>{t.title}</h2>
          <p className="lp-sub">{t.sub}</p>
        </div>
        <h3 style={{ marginBottom: "var(--spacing-3)" }}>{t.useTitle}</h3>
        <div className="lp-table-wrap">
          <table className="lp-table" data-testid="liner-use">
            <thead><tr>{t.useHead.map((h) => <th key={h}>{h}</th>)}</tr></thead>
            <tbody>{t.use.map(([what, where, how]) => <tr key={what}><th>{what}</th><td>{where}</td><td>{how}</td></tr>)}</tbody>
          </table>
        </div>
        <div className="lp-head" style={{ marginTop: "var(--spacing-10)" }}>
          <h3>{t.measureTitle}</h3>
          <p className="lp-sub">{t.measureSub}</p>
        </div>
        <Flow items={t.measureFlow} testId="liner-measure" />
        <h3 style={{ marginTop: "var(--spacing-10)", marginBottom: "var(--spacing-3)" }}>{fill(t.tableTitle, { date: routingReport.date, n: routingReport.repeat })}</h3>
        <div className="lp-table-wrap">
          <table className="lp-table" data-testid="liner-routing">
            <thead><tr>{t.tableHead.map((h) => <th key={h}>{h}</th>)}</tr></thead>
            <tbody>
              {routingReport.rows.map((r) => (
                <tr key={r.task}><th>{t.tasks[r.task as keyof typeof t.tasks]}</th><td>{money(r.balanced)}</td><td>{money(r.cost)}</td><td>{r.costModels.join(", ")}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        {now && before ? <p className="lp-sub" style={{ marginTop: "var(--spacing-4)" }}>{fill(t.quality, { cases: now.cases, cost: now.total, balanced: before.total })}</p> : null}
        <p className="lp-note" style={{ marginTop: "var(--spacing-2)" }}>{t.command}</p>
        <h3 style={{ marginTop: "var(--spacing-10)", marginBottom: "var(--spacing-3)" }}>{t.limitsTitle}</h3>
        <ul className="lp-list">{t.limits.map((x) => <li key={x}>{x}</li>)}</ul>
      </div>
    </section>
  );
}

export function LandingView({ locale, t }: { locale: Locale; t: LandingCopy }) {
  const guide = localePath(locale, "/guide");
  useHtmlLang(locale);
  // 예전 초대 링크(/#join=...)로 들어오면 앱으로 보낸다.
  useEffect(() => {
    if (window.location.hash.startsWith("#join=")) window.location.replace(`/app${window.location.hash}`);
  }, []);

  return (
    <div className="lp" lang={locale}>
      <header className="lp-nav">
        <div className="lp-wrap">
          <span className="lp-brand"><img src="/icon-192.png" alt="" />{t.brand}<span className="lp-beta">{t.beta}</span></span>
          <nav className="lp-nav-links">
            <span className="lp-hide-sm"><Button label={t.nav.demo} variant="ghost" size="sm" href="#demo" /></span>
            <span className="lp-hide-sm"><Button label={t.nav.how} variant="ghost" size="sm" href="#how" /></span>
            <span className="lp-hide-xs"><Button label={t.nav.guide} variant="ghost" size="sm" href={guide} /></span>
            <span className="lp-hide-sm"><Button label={t.nav.tech} variant="ghost" size="sm" href="#tech" /></span>
            <span className="lp-hide-sm"><Button label={t.nav.faq} variant="ghost" size="sm" href="#faq" /></span>
            <span className="lp-hide-xs"><Button label={t.nav.waitlist} variant="ghost" size="sm" href="#waitlist" /></span>
            <LangSwitch locale={locale} path="/" label={t.langLabel} compact />
            <Button label={t.nav.cta} variant="primary" size="sm" href="/app" />
          </nav>
        </div>
      </header>

      <main>
        <section>
          <div className="lp-wrap lp-hero">
            <div className="lp-hero-text">
              <p className="lp-eyebrow">{t.hero.eyebrow}</p>
              <h1>{t.hero.title}</h1>
              <p className="lp-lead">{t.hero.lead}</p>
              <div className="lp-cta">
                <Button label={t.hero.ctaTry} variant="primary" size="lg" href="/app" />
                <Button label={t.hero.ctaGuide} size="lg" href={guide} />
                <Button label={t.hero.ctaWaitlist} size="lg" href="#waitlist" />
              </div>
              <p className="lp-note">{t.hero.note[0]}<strong>{t.hero.note[1]}</strong>{t.hero.note[2]}</p>
              {t.appNotice ? <p className="lp-note lp-notice" data-testid="app-notice">{t.appNotice}</p> : null}
              {/* 큰 화면에서 보다가 휴대폰으로 옮겨 갈 때 쓰는 QR 코드. 휴대폰 폭에서는 숨긴다. 그림은 public/qr-app.svg */}
              <div className="lp-qr" data-testid="qr">
                <img src="/qr-app.svg" alt={t.hero.qr.alt} width={112} height={112} />
                <p><strong>{t.hero.qr.title}</strong><span>{t.hero.qr.caption}</span></p>
              </div>
            </div>
            <Phone src="3-agent" alt={t.hero.shotAlt} />
          </div>
        </section>

        <section id="demo">
          <div className="lp-wrap">
            <div className="lp-head">
              <p className="lp-eyebrow">{t.demo.eyebrow}</p>
              <h2>{t.demo.title}</h2>
              <p className="lp-sub">{t.demo.sub}</p>
            </div>
            {/* 영상은 누를 때까지 내려받지 않는다 (preload="none"). 그동안은 대표 그림을 보여 준다. */}
            <video className="lp-video" controls preload="none" playsInline poster="/demo/poster.jpg" width={1920} height={1080} data-testid="demo-video">
              <source src="/demo/open-receipt-demo.mp4" type="video/mp4" />
              {t.demo.fallback} <a href="/demo/open-receipt-demo.mp4">{t.demo.download}</a>
            </video>
            <div className="lp-cta" style={{ marginTop: "var(--spacing-4)" }}>
              <Button label={t.demo.ctaGuide} href={guide} />
              <Button label={t.demo.ctaTry} variant="primary" href="/app" />
            </div>
          </div>
        </section>

        <section className="lp-tint">
          <div className="lp-wrap">
            <div className="lp-head">
              <p className="lp-eyebrow">{t.why.eyebrow}</p>
              <h2>{t.why.title}</h2>
              <p className="lp-sub">{t.why.sub}</p>
            </div>
            <Flow items={t.why.flow} />
            <p className="lp-sub" style={{ marginTop: "var(--spacing-6)" }}>{t.why.after}</p>
          </div>
        </section>

        <section>
          <div className="lp-wrap">
            <div className="lp-head">
              <p className="lp-eyebrow">{t.uses.eyebrow}</p>
              <h2>{t.uses.title}</h2>
            </div>
            <Cards items={t.uses.cards} />
          </div>
        </section>

        <section id="how" className="lp-tint">
          <div className="lp-wrap">
            <div className="lp-head">
              <p className="lp-eyebrow">{t.how.eyebrow}</p>
              <h2>{t.how.title}</h2>
              <p className="lp-sub">{t.how.sub}</p>
            </div>
            <ol className="lp-steps">
              {t.how.steps.map((s, i) => (
                <li className="lp-step" key={s.title}>
                  <div className="lp-step-text">
                    <span className="lp-step-no">{fill(t.how.stepNo, { n: i + 1 })}</span>
                    <h3>{s.title}</h3>
                    <p>{s.body}</p>
                  </div>
                  <div className="lp-step-media">
                    {s.shots.length === 1
                      ? <Phone src={s.shots[0][0]} alt={s.shots[0][1]} />
                      : <div className="lp-pair">{s.shots.map(([src, alt]) => <Phone key={src} src={src} alt={alt} />)}</div>}
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section>
          <div className="lp-wrap">
            <div className="lp-head">
              <p className="lp-eyebrow">{t.roles.eyebrow}</p>
              <h2>{t.roles.title}</h2>
            </div>
            <div className="lp-table-wrap">
              <table className="lp-table">
                <thead><tr>{t.roles.head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
                <tbody>
                  {t.roles.rows.map(([role, see, act]) => <tr key={role}><th>{role}</th><td>{see}</td><td>{act}</td></tr>)}
                </tbody>
              </table>
            </div>
            <p className="lp-sub" style={{ marginTop: "var(--spacing-6)" }}>{t.roles.sub}</p>
            <div className="lp-cta" style={{ marginTop: "var(--spacing-3)" }}>
              <Button label={t.roles.submitter} href={`${guide}#submitter`} />
              <Button label={t.roles.approver} href={`${guide}#approver`} />
              <Button label={t.roles.sponsor} href={`${guide}#sponsor`} />
            </div>
          </div>
        </section>

        <section className="lp-tint">
          <div className="lp-wrap">
            <div className="lp-head">
              <p className="lp-eyebrow">{t.principles.eyebrow}</p>
              <h2>{t.principles.title}</h2>
            </div>
            <Cards items={t.principles.cards} />
          </div>
        </section>

        <EvalSection locale={locale} t={t.evals} />

        <LinerSection t={t.liner} />

        <section id="tech">
          <div className="lp-wrap">
            <div className="lp-head">
              <p className="lp-eyebrow">{t.tech.eyebrow}</p>
              <h2>{t.tech.title}</h2>
              <p className="lp-sub">{t.tech.sub}</p>
            </div>
            <Flow items={t.tech.flow} />
            <div className="lp-two" style={{ marginTop: "var(--spacing-8)" }}>
              <div>
                <h3>{t.tech.toolsTitle}</h3>
                <ul className="lp-list" style={{ marginTop: "var(--spacing-3)" }}><Pairs items={t.tech.tools} /></ul>
              </div>
              <div>
                <h3>{t.tech.structureTitle}</h3>
                <ul className="lp-list" style={{ marginTop: "var(--spacing-3)" }}><Pairs items={t.tech.structure} /></ul>
              </div>
            </div>
            <div className="lp-head" id="cli" style={{ marginTop: "var(--spacing-10)" }}>
              <h3>{t.tech.cliTitle}</h3>
              <p className="lp-sub">{t.tech.cliSub}</p>
            </div>
            <pre className="lp-code" data-testid="cli-code"><code>{t.tech.cliCode}</code></pre>
            <ul className="lp-list" style={{ marginTop: "var(--spacing-4)" }}><Pairs items={t.tech.cli} /></ul>
            <div className="lp-cta" style={{ marginTop: "var(--spacing-4)" }}>
              <Button label={t.tech.ctaCli} variant="ghost" href="/developers#cli" />
            </div>
            <div className="lp-head" id="ledger" style={{ marginTop: "var(--spacing-10)" }}>
              <h3>{t.tech.ledgerTitle}</h3>
              <p className="lp-sub">{t.tech.ledgerSub}</p>
            </div>
            <Flow items={t.tech.ledgerFlow} testId="ledger-flow" />
            <ul className="lp-list" style={{ marginTop: "var(--spacing-4)" }}><Pairs items={t.tech.ledger} /></ul>
            <div className="lp-cta" style={{ marginTop: "var(--spacing-6)" }}>
              <Button label={t.tech.ctaDev} href="/developers" />
              <Button label={t.tech.ctaAgui} variant="ghost" href="https://docs.ag-ui.com/" target="_blank" rel="noreferrer" />
            </div>
          </div>
        </section>

        <section id="system">
          <div className="lp-wrap">
            <div className="lp-head">
              <p className="lp-eyebrow">{t.system.eyebrow}</p>
              <h2>{t.system.title}</h2>
              <p className="lp-sub">{t.system.sub}</p>
            </div>
            {/* 그림 안의 글은 아직 한국어뿐이라, 다른 언어에서는 설명과 개발자 안내로 가는 단추만 둔다 */}
            {locale === "ko" ? <SystemMap /> : null}
            <div className="lp-cta" style={{ marginTop: "var(--spacing-6)" }}>
              <Button label={t.system.cta} href="/developers#system" />
            </div>
          </div>
        </section>

        <section className="lp-tint" id="open-source">
          <div className="lp-wrap lp-two">
            <div className="lp-head" style={{ marginBottom: 0 }}>
              <p className="lp-eyebrow">{t.oss.eyebrow}</p>
              <h2>{t.oss.title}</h2>
              <p className="lp-sub">{t.oss.sub}</p>
              {SOURCE_URL
                ? <div className="lp-cta"><Button label={t.oss.ctaSource} href={SOURCE_URL} target="_blank" rel="noreferrer" /></div>
                : <p className="lp-note">{t.oss.pending}</p>}
            </div>
            <ul className="lp-list"><Pairs items={t.oss.items} /></ul>
          </div>
        </section>

        <section>
          <div className="lp-wrap">
            <div className="lp-head">
              <p className="lp-eyebrow">{t.mission.eyebrow}</p>
              <h2>{t.mission.title}</h2>
              <p className="lp-sub">{t.mission.sub}</p>
            </div>
            <ul className="lp-list">{t.mission.items.map((it) => <li key={it}>{it}</li>)}</ul>
          </div>
        </section>

        <section id="faq" data-testid="faq">
          <div className="lp-wrap">
            <div className="lp-head">
              <p className="lp-eyebrow">{t.faq.eyebrow}</p>
              <h2>{t.faq.title}</h2>
              <p className="lp-sub">{t.faq.sub}</p>
            </div>
            <div className="lp-faq">
              {t.faq.items.map(([q, a]) => (
                <details key={q}>
                  <summary>{q}</summary>
                  <p>{a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section id="waitlist" className="lp-tint">
          <div className="lp-wrap">
            <div className="lp-head" style={{ alignItems: "center", textAlign: "center" }}>
              <p className="lp-eyebrow">{t.waitlist.eyebrow}</p>
              <h2>{t.waitlist.title}</h2>
              <p className="lp-sub">{t.waitlist.sub}</p>
            </div>
            <div className="lp-wait"><WaitlistForm locale={locale} t={t.waitlist.form} /></div>
          </div>
        </section>
      </main>

      <footer className="lp-footer">
        <div className="lp-wrap">
          <span>{t.footer.line}</span>
          <span><a href="/app">{t.footer.app}</a> · <a href={guide}>{t.footer.guide}</a> · <a href="/developers">{t.footer.dev}</a> · <a href="/privacy">{t.footer.privacy}</a> · <a href="/terms">{t.footer.terms}</a>{SOURCE_URL ? <> · <a href={SOURCE_URL} target="_blank" rel="noreferrer">{t.footer.source}</a></> : null}</span>
          <LangSwitch locale={locale} path="/" label={t.langLabel} />
        </div>
      </footer>
    </div>
  );
}
