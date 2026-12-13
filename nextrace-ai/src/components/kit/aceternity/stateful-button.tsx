"use client";
// Aceternity Stateful Button, restrained for this console: idle → loading → success.
// Success is shown only when onClick resolves; the spinner is mounted only while loading (nothing loops
// at rest) and all three faces share one grid cell so the button never changes size.
import React, { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { cn } from "@/lib/utils";

export type ButtonState = "idle" | "loading" | "success";

interface ButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "onClick" | "onError"> {
  children: React.ReactNode;
  loadingLabel: string;
  successLabel: string;
  /** The work to do. Success is shown only if this resolves without throwing. */
  onClick: () => void | Promise<void>;
  /** Runs after the success state has been visible. */
  onDone?: () => void;
  onError?: (error: unknown) => void;
}

const LOADING_MS = 180;
const SUCCESS_MS = 600;

export const Button = ({
  className,
  children,
  loadingLabel,
  successLabel,
  onClick,
  onDone,
  onError,
  ...props
}: ButtonProps) => {
  const [state, setState] = useState<ButtonState>("idle");
  const busy = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const wait = (ms: number) =>
    new Promise<void>((resolve) => {
      timer.current = setTimeout(resolve, ms);
    });

  const handleClick = async () => {
    if (busy.current) return;
    busy.current = true;
    setState("loading");
    await wait(LOADING_MS);
    try {
      await onClick();
    } catch (error) {
      busy.current = false;
      setState("idle");
      onError?.(error);
      return;
    }
    setState("success");
    await wait(SUCCESS_MS);
    busy.current = false;
    setState("idle");
    onDone?.();
  };

  const face = (id: ButtonState, content: React.ReactNode) => (
    <motion.span
      className="sb-face"
      initial={false}
      animate={{ opacity: state === id ? 1 : 0 }}
      transition={{ duration: 0.15, ease: "easeOut" }}
      aria-hidden={state !== id}
      // "inherit", not "visible": a face must stay hidden and unclickable when an ancestor is hidden.
      style={{ visibility: state === id ? "inherit" : "hidden" }}
    >
      {content}
    </motion.span>
  );

  return (
    <button
      type="button"
      className={cn("sb", className)}
      data-state={state}
      aria-busy={state === "loading"}
      aria-live="polite"
      {...props}
      onClick={handleClick}
    >
      {face("idle", children)}
      {face("loading", <>{state === "loading" && <Loader />}{loadingLabel}</>)}
      {face("success", <><CheckIcon />{successLabel}</>)}
    </button>
  );
};

const iconProps = {
  xmlns: "http://www.w3.org/2000/svg",
  width: 16,
  height: 16,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

const Loader = () => (
  <svg {...iconProps} className="sb-spin">
    <path d="M12 3a9 9 0 1 0 9 9" />
  </svg>
);

const CheckIcon = () => (
  <svg {...iconProps} className="sb-check">
    <path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0" />
    <path d="M9 12l2 2l4 -4" />
  </svg>
);
