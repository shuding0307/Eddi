import Link from 'next/link';

export function AppHeader() {
  return (
    <header className="border-b border-ink/10">
      <div className="mx-auto flex h-14 w-full max-w-3xl items-center justify-between px-5">
        <Link href="/" className="text-lg font-extrabold tracking-tight">
          Eddi
        </Link>
        <span className="text-xs text-ink/50">9:16 숏폼 자동 편집</span>
      </div>
    </header>
  );
}
