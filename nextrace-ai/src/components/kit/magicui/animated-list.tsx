"use client"

// Magic UI Animated List, restrained for this console: items keep their order and their space from the
// first frame (nothing below moves); each one only fades in, 180ms ease-out, a beat after the previous.

import React from "react"
import { motion, useReducedMotion } from "motion/react"

export function AnimatedListItem({
  children,
  delay = 0,
}: {
  children: React.ReactNode
  delay?: number
}) {
  const reduced = useReducedMotion()
  return (
    <motion.li
      initial={reduced ? false : { opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: "easeOut", delay }}
    >
      {children}
    </motion.li>
  )
}

export interface AnimatedListProps {
  children: React.ReactNode
  className?: string
  /** Gap between item entrances, in ms. */
  delay?: number
}

export const AnimatedList = React.memo(
  ({ children, className, delay = 70 }: AnimatedListProps) => (
    <ul className={className}>
      {React.Children.toArray(children).map((item, i) => (
        <AnimatedListItem
          key={(item as React.ReactElement).key ?? i}
          delay={(i * delay) / 1000}
        >
          {item}
        </AnimatedListItem>
      ))}
    </ul>
  )
)

AnimatedList.displayName = "AnimatedList"
