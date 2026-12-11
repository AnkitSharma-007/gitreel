import Link, { type LinkProps } from 'next/link';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/cn';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost';
export type ButtonSize = 'md' | 'lg';

const BASE =
  'inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-2xl font-semibold ' +
  'transition-[background-color,opacity,transform] duration-150 select-none ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan ' +
  'active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none';

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-paper text-ink-950 hover:bg-paper/90',
  secondary: 'bg-ink-900/80 text-paper ring-1 ring-ink-700 hover:bg-ink-700/80 backdrop-blur',
  ghost: 'text-paper hover:bg-paper/10',
};

const SIZES: Record<ButtonSize, string> = {
  md: 'px-4 py-2.5 text-base',
  lg: 'px-6 py-4 text-lg',
};

export function buttonClass(
  variant: ButtonVariant = 'primary',
  size: ButtonSize = 'md',
  className?: string,
): string {
  return cn(BASE, VARIANTS[variant], SIZES[size], className);
}

export interface ButtonProps extends ComponentProps<'button'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export function Button({
  variant = 'primary',
  size = 'md',
  className,
  type = 'button',
  ...rest
}: ButtonProps) {
  return <button type={type} className={buttonClass(variant, size, className)} {...rest} />;
}

export interface ButtonLinkProps extends Omit<LinkProps<string>, 'className'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  children: ReactNode;
}

export function ButtonLink({
  variant = 'primary',
  size = 'md',
  className,
  ...rest
}: ButtonLinkProps) {
  return <Link className={buttonClass(variant, size, className)} {...rest} />;
}
