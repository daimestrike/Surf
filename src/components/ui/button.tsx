import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 text-[13px] font-medium transition-all duration-150 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40 select-none whitespace-nowrap",
  {
    variants: {
      variant: {
        default:   "bg-[#111] text-white hover:bg-[#222] active:scale-[0.97] rounded-xl shadow-sm",
        destructive: "bg-red-500 text-white hover:bg-red-600 active:scale-[0.97] rounded-xl",
        outline:   "border border-black/10 bg-white/80 text-[#333] hover:bg-white active:scale-[0.97] rounded-xl shadow-sm",
        secondary: "bg-black/6 text-[#333] hover:bg-black/10 active:scale-[0.97] rounded-xl",
        ghost:     "text-[#3f3f44] hover:bg-black/[0.06] hover:text-[#111] active:scale-[0.97] rounded-lg",
        link:      "text-[#111] underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 px-3.5",
        sm:      "h-7 px-2.5 text-[12px]",
        lg:      "h-10 px-5 text-[14px]",
        icon:    "h-9 w-9",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, ...props }, ref) => (
    <button className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />
  )
);
Button.displayName = "Button";

export { Button, buttonVariants };
