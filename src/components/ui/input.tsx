"use client";

import { useId, type InputHTMLAttributes, type ReactNode, type Ref, type TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

const fieldBase =
  "w-full rounded-control border border-line bg-field px-3.5 text-base text-ink placeholder:text-ink-3 transition-colors " +
  "focus:border-line-strong focus:outline-none disabled:opacity-50 aria-[invalid=true]:border-danger";

type FieldWrapProps = { label?: ReactNode; hint?: ReactNode; error?: ReactNode; className?: string };

function FieldWrap({ id, label, hint, error, className, children }: FieldWrapProps & { id: string; children: ReactNode }) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      {label && (
        <label htmlFor={id} className="text-sm font-semibold text-ink-2">
          {label}
        </label>
      )}
      {children}
      {error ? (
        <p id={`${id}-msg`} role="alert" className="text-xs text-danger">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-msg`} className="text-xs text-ink-3">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "className"> &
  FieldWrapProps & {
    inputClassName?: string;
    /** Element inside the field at the start side (e.g. a search icon). */
    start?: ReactNode;
    ref?: Ref<HTMLInputElement>;
  };

export function Input({ label, hint, error, className, inputClassName, start, id, ...rest }: InputProps) {
  const auto = useId();
  const fieldId = id ?? auto;
  return (
    <FieldWrap id={fieldId} label={label} hint={hint} error={error} className={className}>
      <div className="relative">
        {start && <span className="pointer-events-none absolute inset-y-0 start-3.5 flex items-center text-ink-3">{start}</span>}
        <input
          id={fieldId}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || hint ? `${fieldId}-msg` : undefined}
          className={cn(fieldBase, "h-[46px]", start ? "ps-10" : undefined, inputClassName)}
          {...rest}
        />
      </div>
    </FieldWrap>
  );
}

export type TextareaProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "className"> &
  FieldWrapProps & { inputClassName?: string; ref?: Ref<HTMLTextAreaElement> };

export function Textarea({ label, hint, error, className, inputClassName, id, rows = 2, ...rest }: TextareaProps) {
  const auto = useId();
  const fieldId = id ?? auto;
  return (
    <FieldWrap id={fieldId} label={label} hint={hint} error={error} className={className}>
      <textarea
        id={fieldId}
        rows={rows}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? `${fieldId}-msg` : undefined}
        className={cn(fieldBase, "min-h-11 resize-y bg-field-2 px-3 py-2.5", inputClassName)}
        {...rest}
      />
    </FieldWrap>
  );
}
