import type { Metadata } from "next"
import { ArrowRight, FileText, Mail, Phone } from "lucide-react"

import donateFallback from "@/content/donate.json"
import siteFallback from "@/content/site.json"
import { BrandRule } from "@/components/brand-rule"
import { PageHero } from "@/components/page-hero"
import { SectionHeading } from "@/components/section-heading"
import { getContent } from "@/lib/cms/content"

export async function generateMetadata(): Promise<Metadata> {
  const donate = await getContent("donate", donateFallback)
  return {
    title: donate.seo?.title || donateFallback.seo.title,
    description: donate.seo?.description || donateFallback.seo.description,
  }
}

export default async function DonatePage() {
  const [site, donate] = await Promise.all([getContent("site", siteFallback), getContent("donate", donateFallback)])
  const { hero, intro, quote, waysToGive: ways, questions } = donate
  const philanthropy = site.contacts.find((c) => c.role === "Director of Philanthropy")

  return (
    <>
      <PageHero
        eyebrow={hero.eyebrow}
        title={hero.title}
        body={hero.body}
        image={hero.image}
        imageAlt={hero.imageAlt}
      />

      {/* Intro */}
      <section className="mx-auto max-w-3xl px-6 py-20 sm:py-24">
        <BrandRule />
        <div className="mt-6 flex flex-col gap-5 text-pretty text-lg leading-relaxed text-muted-foreground">
          {intro.paragraphs.filter(Boolean).map((paragraph, index) => (
            <p key={index}>{paragraph}</p>
          ))}
        </div>
      </section>

      {/* Pull quote */}
      {quote.text ? (
        <section className="border-y border-border bg-primary py-16 text-primary-foreground sm:py-20">
          <blockquote className="mx-auto max-w-4xl px-6 text-center">
            <p className="text-balance font-display text-3xl font-semibold leading-tight sm:text-4xl">
              &ldquo;{quote.text}&rdquo;
            </p>
          </blockquote>
        </section>
      ) : null}

      {/* How to give */}
      <section className="mx-auto max-w-7xl px-6 py-20 sm:py-24">
        <SectionHeading eyebrow={ways.eyebrow} title={ways.title} intro={ways.intro} />

        <ul className="mt-12 grid gap-6 lg:grid-cols-3">
          {/* Checks */}
          <li className="ssc-card flex flex-col gap-4 p-8">
            <h3 className="font-display text-xl font-semibold">{ways.checks.title}</h3>
            <p className="leading-relaxed text-muted-foreground">{ways.checks.body}</p>
            <address className="not-italic leading-relaxed">
              Sheboygan Senior Community
              <br />
              {ways.checks.attention ? (
                <>
                  {ways.checks.attention}
                  <br />
                </>
              ) : null}
              {site.address.street}
              <br />
              {site.address.city}, {site.address.state} {site.address.zip}
            </address>
            <a
              href={site.donorForm}
              target="_blank"
              rel="noreferrer"
              className="group mt-auto inline-flex w-fit items-center gap-2 ssc-btn-shape border border-primary px-5 py-3 font-display text-sm font-semibold transition-colors hover:bg-primary hover:text-primary-foreground"
            >
              <FileText className="size-4" aria-hidden="true" />
              {ways.checks.buttonLabel}
            </a>
          </li>

          {/* Stock */}
          <li className="ssc-card flex flex-col gap-4 p-8">
            <h3 className="font-display text-xl font-semibold">{ways.stock.title}</h3>
            <p className="leading-relaxed text-muted-foreground">{ways.stock.body}</p>
            {site.developmentPhone ? <p className="font-semibold">{site.developmentPhone}</p> : null}
            <a
              href={site.phoneHref}
              className="group mt-auto inline-flex w-fit items-center gap-2 ssc-btn-shape border border-primary px-5 py-3 font-display text-sm font-semibold transition-colors hover:bg-primary hover:text-primary-foreground"
            >
              <Phone className="size-4" aria-hidden="true" />
              {ways.stock.buttonLabel}
            </a>
          </li>

          {/* Online */}
          <li className="flex flex-col gap-4 rounded-2xl border border-accent bg-card p-8">
            <h3 className="font-display text-xl font-semibold">{ways.online.title}</h3>
            <p className="leading-relaxed text-muted-foreground">{ways.online.body}</p>
            <a
              href={site.onlineGiving}
              target="_blank"
              rel="noreferrer"
              className="group mt-auto inline-flex w-fit items-center gap-2 ssc-btn-shape bg-accent px-5 py-3 font-display text-sm font-semibold text-accent-foreground transition-transform hover:-translate-y-0.5"
            >
              {ways.online.buttonLabel}
              <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" aria-hidden="true" />
            </a>
          </li>
        </ul>
      </section>

      {/* Questions */}
      {questions.show !== false && questions.title ? (
        <section className="mx-auto max-w-7xl px-6 pb-20 sm:pb-24">
          <div className="flex flex-col gap-6 rounded-3xl bg-secondary p-8 sm:p-12 lg:flex-row lg:items-center lg:justify-between">
            <div className="max-w-2xl">
              <h2 className="font-display text-2xl font-semibold">{questions.title}</h2>
              {questions.body ? (
                <p className="mt-3 text-pretty leading-relaxed text-muted-foreground">{questions.body}</p>
              ) : null}
            </div>
            <div className="flex shrink-0 flex-col gap-3 sm:flex-row">
              <a
                href={site.phoneHref}
                className="inline-flex items-center justify-center gap-2 ssc-btn-shape bg-primary px-6 py-3.5 font-display font-semibold text-primary-foreground transition-transform hover:-translate-y-0.5"
              >
                <Phone className="size-4" aria-hidden="true" />
                {site.phone}
              </a>
              {philanthropy?.email ? (
                <a
                  href={`mailto:${philanthropy.email}`}
                  className="inline-flex items-center justify-center gap-2 ssc-btn-shape border border-primary px-6 py-3.5 font-display font-semibold transition-colors hover:bg-primary hover:text-primary-foreground"
                >
                  <Mail className="size-4" aria-hidden="true" />
                  Email
                </a>
              ) : null}
            </div>
          </div>
        </section>
      ) : null}
    </>
  )
}
