import type { ComponentProps } from "react";
import { ChevronUpDownIcon } from "@heroicons/react/20/solid";

export default function NativeSelect({ className = "", wrapperClassName = "", ...props }: ComponentProps<"select"> & { wrapperClassName?: string }) {
  return (
    <span className={`relative min-w-0 ${wrapperClassName}`}>
      <select {...props} className={`w-full appearance-none truncate pr-8 ${className}`} />
      <ChevronUpDownIcon className="pointer-events-none absolute right-2 top-1/2 h-4 w-4 -translate-y-1/2 text-text-tertiary" aria-hidden="true" />
    </span>
  );
}
