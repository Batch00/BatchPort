"use client";

import { useEffect } from "react";

import { Button } from "@/components/ui/button";

const RETRY_MS = 5000;

// proxy.ts shows this at the address the visitor asked for when it cannot
// check the session, so a reload returns there once Supabase answers again.
export default function CantConnectPage() {
  useEffect(() => {
    const timer = setTimeout(() => window.location.reload(), RETRY_MS);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-[#0a0a0a] p-6 text-center">
      <h1 className="text-xl font-semibold tracking-tight">
        Can&apos;t connect
      </h1>
      <p className="max-w-sm text-sm text-foreground/60">
        You are still signed in. This page tries again every few seconds.
      </p>
      <Button
        onClick={() => window.location.reload()}
        className="bg-brand text-brand-foreground hover:bg-brand/90"
      >
        Try again
      </Button>
    </div>
  );
}
