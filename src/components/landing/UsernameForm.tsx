'use client';
import type { Route } from 'next';
import { useRouter } from 'next/navigation';
import { useId, useState, type FormEvent } from 'react';
import { UI } from '@/core/copy';
import { LOGIN_MAX_LENGTH, parseLoginInput } from '@/core/username';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/cn';

/** Accepts `octocat`, `@octocat`, `github.com/octocat` or a full profile URL. */
export function UsernameForm() {
  const router = useRouter();
  const [value, setValue] = useState('');
  const [pending, setPending] = useState(false);
  const hintId = useId();
  const inputId = useId();
  const login = parseLoginInput(value);
  const invalid = value.trim() !== '' && login === null;
  const s = UI.landing;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!login) return;
    setPending(true);
    router.push(`/${encodeURIComponent(login)}` as Route);
  };

  return (
    <form className="flex flex-col gap-3" onSubmit={onSubmit} noValidate>
      <label
        htmlFor={inputId}
        className="text-paper-64 font-mono text-sm font-medium tracking-[0.04em] uppercase"
      >
        {s.inputLabel}
      </label>
      <div
        className={cn(
          'bg-ink-900 flex items-center rounded-2xl border px-4 py-3 text-lg transition-colors motion-reduce:transition-none',
          invalid
            ? 'border-magenta'
            : 'border-ink-700 focus-within:border-ultraviolet',
        )}
      >
        <span aria-hidden="true" className="text-paper-64 font-mono font-medium select-none">
          {s.inputPrefix}
        </span>
        <input
          id={inputId}
          name="username"
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={s.inputPlaceholder}
          maxLength={LOGIN_MAX_LENGTH + 40}
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="go"
          inputMode="text"
          aria-invalid={invalid}
          aria-describedby={hintId}
          className="placeholder:text-paper-64/60 min-w-0 flex-1 bg-transparent font-mono font-medium outline-none"
        />
      </div>
      <p
        id={hintId}
        aria-live="polite"
        className={cn('min-h-5 text-sm', invalid ? 'text-magenta' : 'sr-only')}
      >
        {invalid ? s.invalidHint : ''}
      </p>
      <Button type="submit" size="lg" disabled={!login || pending}>
        {s.submit}
      </Button>
    </form>
  );
}
