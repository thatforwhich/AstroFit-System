"use client";

import { createContext, useContext } from "react";

// What pages can ask of the app shell (app/(app)/layout.tsx): open the Train sheet from their own
// button (Home's Train action, SPEC §14), and the workout in progress, if any.

export type LiveWorkout = { id: number; name: string };

export type Shell = {
  /** Opens the Train sheet. Focus goes back to `from` when it closes. */
  openTrain: (from: HTMLElement) => void;
  live: LiveWorkout | null;
};

export const ShellContext = createContext<Shell>({ openTrain: () => {}, live: null });

export const useShell = () => useContext(ShellContext);
