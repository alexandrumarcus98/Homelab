import type { ElementType, ReactNode } from "react";

export interface CardProps {
  title?: string;
  actions?: ReactNode;
  children: ReactNode;
  as?: ElementType;
  className?: string;
}

export function Card({ title, actions, children, as: Tag = "section", className = "" }: CardProps) {
  return (
    <Tag
      className={["bg-surface-container border border-outline-variant rounded-lg p-gutter-xl", className]
        .filter(Boolean)
        .join(" ")}
    >
      {title || actions ? (
        <div className="mb-gutter-lg flex flex-wrap items-center justify-between gap-gutter-sm">
          {title ? <h2 className="font-display text-headline-md text-on-surface">{title}</h2> : <span />}
          {actions ? <div className="flex items-center gap-gutter-sm">{actions}</div> : null}
        </div>
      ) : null}
      {children}
    </Tag>
  );
}
