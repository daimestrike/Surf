import * as React from "react";
import { cn } from "@/lib/utils";

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {}

const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, ...props }, ref) => (
    <textarea
      className={cn(
        "flex min-h-[80px] w-full rounded-xl border border-black/10 bg-white/80 px-3 py-2 text-[13px] text-[#111] placeholder:text-[#86868b] focus:outline-none focus:ring-2 focus:ring-black/12 focus:border-black/20 disabled:opacity-50 resize-none transition-all duration-150",
        className
      )}
      ref={ref}
      {...props}
    />
  )
);
Textarea.displayName = "Textarea";

export { Textarea };
