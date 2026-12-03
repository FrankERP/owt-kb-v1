import Image from "next/image";
import type { ReactNode } from "react";
import { PAGE_LEDE, PAGE_TITLE } from "@/app/utils/homeHero";
import { revealProps } from "@/app/utils/reveal";

type StatusScreenProps = {
  title: string;
  lede: string;
  detail?: ReactNode;
  children: ReactNode;
};

/**
 * Shared presentational shell for transition and dead-end screens
 * (`error.tsx`, `not-found.tsx`, `posts/not-found.tsx`, `auth/not-a-member`).
 *
 * Mirrors the sign-in screen's page head (ADR-0070): the Backstage mark,
 * `PAGE_TITLE`, `PAGE_LEDE`, optional 15 px detail copy, and full-width house
 * `Button` actions passed as `children`. Neutral module (no `"use client"`),
 * so Server Components (the 404s) and Client Components (`error.tsx`,
 * `not-a-member`) share the exact same shell.
 */
export default function StatusScreen({
  title,
  lede,
  detail,
  children,
}: StatusScreenProps) {
  return (
    <div className="flex min-h-screen items-center justify-center px-6 py-12 sm:py-16">
      <div className="w-full max-w-md md:max-w-[440px]" {...revealProps(0)}>
        <div className="space-y-4 md:space-y-5">
          <Image
            src="/icons/backstage-v2-192.png"
            alt=""
            width={88}
            height={88}
            priority
            className="brand-lockup-mark h-[72px] w-[72px] rounded-[20px] md:h-[88px] md:w-[88px] md:rounded-[24px]"
          />
          <h1 className={PAGE_TITLE}>{title}</h1>
          <p className={PAGE_LEDE}>{lede}</p>
        </div>

        <div className="mt-9 space-y-6 md:mt-10">
          {detail ? (
            <p className="font-body text-[15px] leading-snug text-ink-dim">
              {detail}
            </p>
          ) : null}
          <div className="space-y-3">{children}</div>
        </div>
      </div>
    </div>
  );
}
