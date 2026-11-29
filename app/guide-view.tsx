// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * 사용 안내의 화면 (/guide, /en/guide). 등록자, 승인자, 후원자가 각자 무엇을 누르면 되는지 실제 화면으로 보여 준다.
 * 문장은 언어별로 lib/copy/guide.<언어>.ts에 있고, 주소별 페이지(app/guide/page.tsx, app/en/guide/page.tsx)가 골라 넘긴다.
 * 화면 사진(public/guide/)은 e2e/guide-shots.spec.ts가 실제 앱을 캡처해 만든다. 눌러야 할 곳에 빨간 테두리가 있다.
 * 배치는 소개 페이지와 같은 app/landing.css를 쓴다.
 */
"use client";

import { Button } from "@astryxdesign/core/Button";
import type { GuideCopy } from "@/lib/copy/guide.ko";
import { fill, localePath, type Locale } from "@/lib/i18n";
import "./landing.css";
import { LangSwitch, useHtmlLang } from "./lang-switch";

export function GuideView({ locale, t }: { locale: Locale; t: GuideCopy }) {
  const roles = t.roles;
  const home = localePath(locale, "/");
  useHtmlLang(locale);
  return (
    <div className="lp gd" lang={locale}>
      <header className="lp-nav">
        <div className="lp-wrap">
          <a className="lp-brand" href={home}><img src="/icon-192.png" alt="" />{t.brand}</a>
          <nav className="lp-nav-links">
            {roles.map((r) => <span className="lp-hide-sm" key={r.id}><Button label={r.name} variant="ghost" size="sm" href={`#${r.id}`} /></span>)}
            <LangSwitch locale={locale} path="/guide" label={t.langLabel} compact />
            <Button label={t.cta} variant="primary" size="sm" href="/app" />
          </nav>
        </div>
      </header>

      <main>
        <section>
          <div className="lp-wrap">
            <div className="lp-head">
              <p className="lp-eyebrow">{t.hero.eyebrow}</p>
              <h1>{t.hero.title}</h1>
              <p className="lp-lead">{t.hero.lead}</p>
              {t.appNotice ? <p className="lp-note lp-notice" data-testid="app-notice">{t.appNotice}</p> : null}
            </div>
            <div className="lp-grid3" data-testid="guide-roles">
              {roles.map((r) => (
                <a className="lp-card gd-role" href={`#${r.id}`} key={r.id}>
                  <h3>{r.name} <span>({r.who})</span></h3>
                  <p>{r.summary}</p>
                  <b>{fill(t.hero.seeSteps, { n: r.steps.length })}</b>
                </a>
              ))}
            </div>
            <h2 className="gd-flow-title">{t.hero.flowTitle}</h2>
            <ol className="lp-flow">
              {t.flow.map(([who, what]) => <li key={who + what}><b>{who}</b><span>{what}</span></li>)}
            </ol>
            <p className="lp-note" style={{ marginTop: "var(--spacing-4)" }}>{t.hero.note}</p>
          </div>
        </section>

        {roles.map((r, ri) => (
          <section id={r.id} className={ri % 2 === 0 ? "lp-tint" : undefined} key={r.id}>
            <div className="lp-wrap">
              <div className="lp-head">
                <p className="lp-eyebrow">{r.who}</p>
                <h2>{r.heading}</h2>
                <p className="lp-sub">{r.summary}</p>
                <p className="gd-need"><b>{t.needLabel}</b> {r.need}</p>
              </div>
              <ol className="lp-steps">
                {r.steps.map((s, i) => (
                  <li className="lp-step" key={s.shot} data-testid="guide-step">
                    <div className="lp-step-text">
                      <span className="lp-step-no">{fill(t.stepNo, { name: r.name, i: i + 1, n: r.steps.length })}</span>
                      <h3>{s.title}</h3>
                      <ol className="gd-todo">{s.todo.map((todo) => <li key={todo}>{todo}</li>)}</ol>
                      {s.tip ? <p className="gd-tip">{s.tip}</p> : null}
                    </div>
                    <div className="lp-step-media">
                      <div className="lp-phone"><img src={`/guide/${s.shot}.png`} alt={s.alt} width={780} height={1560} loading="lazy" /></div>
                    </div>
                  </li>
                ))}
              </ol>
              <div className="lp-cta gd-next">
                {roles[ri + 1] ? <Button label={fill(t.next, { label: roles[ri + 1].guideLabel })} href={`#${roles[ri + 1].id}`} /> : null}
                <Button label={t.cta} variant="primary" href="/app" />
              </div>
            </div>
          </section>
        ))}

        <section>
          <div className="lp-wrap">
            <div className="lp-head">
              <p className="lp-eyebrow">{t.faq.eyebrow}</p>
              <h2>{t.faq.title}</h2>
            </div>
            <div className="lp-grid3">
              {t.faq.cards.map(([h, p]) => <div className="lp-card" key={h}><h3>{h}</h3><p>{p}</p></div>)}
            </div>
          </div>
        </section>
      </main>

      <footer className="lp-footer">
        <div className="lp-wrap">
          <span>{t.footer.line}</span>
          <span><a href={home}>{t.footer.home}</a> · <a href="/app">{t.footer.app}</a> · <a href="/developers">{t.footer.dev}</a> · <a href="/privacy">{t.footer.privacy}</a> · <a href="/terms">{t.footer.terms}</a></span>
          <LangSwitch locale={locale} path="/guide" label={t.langLabel} />
        </div>
      </footer>
    </div>
  );
}
