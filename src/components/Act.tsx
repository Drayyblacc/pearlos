import type { CSSProperties, ReactNode } from "react";

// One button, one form, values in hidden inputs. Avoids relying on the
// clicked button's name and value being sent, which is not always the case.
export function Act({ action, fields, className, title, style, disabled, children }: {
  action: (fd: FormData) => unknown;
  fields: Record<string, string | number>;
  className?: string; title?: string; style?: CSSProperties; disabled?: boolean; children: ReactNode;
}) {
  return (
    <form action={action as (fd: FormData) => void} style={{ display: "contents" }}>
      {Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={String(v)} />)}
      <button className={className} title={title} style={style} disabled={disabled}>{children}</button>
    </form>
  );
}
