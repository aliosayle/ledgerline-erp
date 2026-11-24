import { Link } from 'react-router-dom';

export default function NotFound() {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-3">
      <h1 className="font-display text-3xl text-brand-ink">404</h1>
      <p className="text-brand-slate">Page not found</p>
      <Link className="text-brand-steel underline" to="/dashboard">
        Back to dashboard
      </Link>
    </div>
  );
}
