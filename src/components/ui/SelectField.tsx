import { ChevronDown } from "lucide-react";
import type { SelectHTMLAttributes } from "react";

type SelectFieldProps = SelectHTMLAttributes<HTMLSelectElement> & {
  wrapperClassName?: string;
};

/** Styled native select with consistent custom chevron and forced-colors fallback. */
export function SelectField({ className = "", wrapperClassName = "", children, ...props }: SelectFieldProps) {
  return (
    <span className={`ui-select-wrap relative inline-flex min-w-0 items-center ${wrapperClassName}`.trim()}>
      <select
        {...props}
        className={`field ui-select cursor-pointer appearance-none pr-8 ${className}`.trim()}
      >
        {children}
      </select>
      <ChevronDown size={14} className="ui-select-chevron pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ui-muted" aria-hidden="true" />
    </span>
  );
}
