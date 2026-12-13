import type { ReactNode } from "react";

export interface MonoProps {
  children: ReactNode;
  size?: "sm" | "md";
  className?: string;
}

export function Mono({ children, size = "md", className = "" }: MonoProps) {
  return (
    <span className={["num", size === "sm" ? "text-mono-sm" : "text-mono-md", className].filter(Boolean).join(" ")}>
      {children}
    </span>
  );
}
