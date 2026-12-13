import type { ReactNode } from "react";

export interface PageHeaderProps {
  title: string;
  description?: string;
  actions?: ReactNode;
}

export function PageHeader({ title, description, actions }: PageHeaderProps) {
  return (
    <header className="mb-gutter-xl flex flex-wrap items-start justify-between gap-gutter-lg">
      <div className="min-w-0 space-y-1">
        <h1 className="font-display text-display-lg-mobile md:text-display-lg text-on-surface">{title}</h1>
        {description ? <p className="text-body-md text-on-surface-variant">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-gutter-sm">{actions}</div> : null}
    </header>
  );
}
