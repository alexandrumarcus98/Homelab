import type { ReactNode } from "react";

export type BentoTone = "amber" | "lilac" | "olive" | "sky";

export interface BentoCardProps {
  tone: BentoTone;
  title: string;
  meta?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}

const TONE_CLASSES: Record<BentoTone, string> = {
  amber: "bg-card-amber",
  lilac: "bg-card-lilac",
  olive: "bg-card-olive",
  sky: "bg-card-sky",
};

export function BentoCard({ tone, title, meta, children, footer, className = "" }: BentoCardProps) {
  return (
    <section
      className={[
        TONE_CLASSES[tone],
        "text-on-card rounded-lg p-gutter-xl flex flex-col justify-between gap-gutter-md",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="flex items-baseline justify-between gap-gutter-sm">
        <h2 className="font-display text-headline-md">{title}</h2>
        {meta ? <div className="text-body-sm opacity-80">{meta}</div> : null}
      </div>
      <div>{children}</div>
      {footer ? <div className="pt-gutter-sm text-body-sm">{footer}</div> : null}
    </section>
  );
}
