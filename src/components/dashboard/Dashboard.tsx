import { Coins, Landmark, Shield, Users } from 'lucide-react';

const tiles = [
  { title: 'Currencies', blurb: 'Base FX catalog with exchange rates', icon: Coins },
  { title: 'Chart of Accounts', blurb: 'Seeded asset / liability / P&L structure', icon: Landmark },
  { title: 'Users & roles', blurb: 'Admin user with full permission set', icon: Users },
  { title: 'Audit trail', blurb: 'Login and mutation events', icon: Shield },
];

export function Dashboard() {
  return (
    <div className="space-y-6 animate-fade-up">
      <div>
        <h1 className="font-display text-2xl font-semibold text-brand-navy tracking-tight">
          Welcome to Ledgerline
        </h1>
        <p className="mt-1 text-brand-slate max-w-2xl">
          Skeleton ERP shell adapted from Trade Order Nexus patterns — sidebar, in-app tabs,
          DevExtreme grids, auth, and foundational admin modules. Domain modules stripped on purpose.
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {tiles.map((t) => {
          const Icon = t.icon;
          return (
            <div
              key={t.title}
              className="rounded-xl border border-slate-200/80 bg-gradient-to-br from-white to-brand-mist/60 p-4 shadow-sm"
            >
              <div className="mb-3 inline-flex h-9 w-9 items-center justify-center rounded-lg bg-brand-navy/90 text-white">
                <Icon className="h-4 w-4" />
              </div>
              <div className="font-display font-semibold text-brand-ink">{t.title}</div>
              <p className="mt-1 text-sm text-brand-slate">{t.blurb}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
}
