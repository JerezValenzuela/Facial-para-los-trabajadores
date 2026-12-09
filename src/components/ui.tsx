import type { ReactNode } from "react";

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="jc-in-left mb-4 flex flex-col gap-3 px-1 pt-2 sm:flex-row sm:items-end sm:justify-between">
      <div className="max-w-[1100px]">
        <h1 className="text-2xl font-semibold text-slate-900 sm:text-[30px] sm:leading-tight">{title}</h1>
        {description && <div className="mt-1 text-[12.5px] text-pretty text-slate-500">{description}</div>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

const noticeStyles = {
  info: "border-sky-200 bg-sky-50 text-sky-900",
  success: "border-emerald-200 bg-emerald-50 text-emerald-900",
  warning: "border-amber-200 bg-amber-50 text-amber-900",
  error: "border-red-200 bg-red-50 text-red-800",
} as const;

export function Notice({
  tone = "info",
  title,
  children,
}: {
  tone?: keyof typeof noticeStyles;
  title?: string;
  children?: ReactNode;
}) {
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`jc-in-top rounded-[20px] border px-4 py-3 text-sm backdrop-blur-xl ${noticeStyles[tone]}`}>
      {title && <p className="font-semibold">{title}</p>}
      {children && <div className={title ? "mt-1" : ""}>{children}</div>}
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="jc-in-top rounded-[20px] border border-dashed border-slate-300 bg-white px-6 py-12 text-center backdrop-blur-xl">
      <span aria-hidden className="mx-auto mb-3 grid h-11 w-11 place-items-center rounded-full bg-slate-100 text-xl text-slate-500 md:hidden">
        ∅
      </span>
      <p className="font-medium text-slate-700">{title}</p>
      {children && <div className="mt-1 text-sm text-slate-500">{children}</div>}
    </div>
  );
}

const badgeTones = {
  gray: "bg-slate-100 text-slate-700",
  green: "bg-emerald-100 text-emerald-800",
  red: "bg-red-100 text-red-800",
  yellow: "bg-amber-100 text-amber-900",
  blue: "bg-sky-100 text-sky-800",
  orange: "bg-brand-100 text-brand-800",
} as const;

export function Badge({ tone = "gray", children }: { tone?: keyof typeof badgeTones; children: ReactNode }) {
  return <span className={`badge ${badgeTones[tone]}`}>{children}</span>;
}

export function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return <p className="field-error">{message}</p>;
}
