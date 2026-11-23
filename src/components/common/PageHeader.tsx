export function PageHeader({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <div className="mb-4">
      <h2 className="font-display text-xl font-semibold text-brand-navy tracking-tight">{title}</h2>
      {subtitle && <p className="text-sm text-brand-slate mt-0.5">{subtitle}</p>}
    </div>
  );
}
