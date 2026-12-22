"use client";
// Sign-in state, AI model and any setup problem.
import { createContext, use } from "react";
import type { Status } from "@/client/types";

export const SessionContext = createContext<Status>({ signed_in: false, password_required: false });

export const useSession = () => use(SessionContext);
