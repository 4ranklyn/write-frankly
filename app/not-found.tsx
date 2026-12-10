import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-6 bg-[var(--surface)] text-[var(--on-surface)]">
      <div className="text-center space-y-4 max-w-sm">
        <h1 className="eh-display-lg text-[var(--on-surface)]">404</h1>
        <p className="eh-body-md text-[var(--on-surface-variant)]">
          The requested reflection or page was not found.
        </p>
        <Link
          href="/"
          className="eh-keycap-primary inline-flex items-center justify-center px-5 rounded eh-label-lg"
        >
          Return to Reflections
        </Link>
      </div>
    </div>
  );
}
