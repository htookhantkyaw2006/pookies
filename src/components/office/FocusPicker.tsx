"use client";

import { useState } from "react";
import { Target } from "lucide-react";
import { useOffice } from "@/lib/data/react";
import { FOCUS_CHOICES, focusBackIn, isFocusing } from "@/lib/presence/focus";
import { Button, FormMessage } from "@/components/ui/controls";

/**
 * Focus time: a stretch of quiet that nobody can knock on. It overrides
 * whatever status you (or the room you're standing in) picked, and lapses on
 * its own, so there is nothing to remember to switch off.
 */
export function FocusPicker() {
  const { state, me, actions } = useOffice();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const focusing = isFocusing(me.focusUntil, state.now);

  const run = async (go: () => Promise<{ ok: boolean; error?: string }>) => {
    setBusy(true);
    setError(null);
    const result = await go();
    if (!result.ok) setError(result.error ?? "That didn't work. Try again.");
    setBusy(false);
  };

  return (
    <div className="flex flex-col gap-2 rounded-2xl bg-sunken p-3">
      <div className="flex items-center gap-2">
        <Target aria-hidden="true" className="size-4 shrink-0 text-focus-ink" />
        <p className="text-sm font-bold text-ink">Focus time</p>
      </div>

      {focusing ? (
        <>
          <p className="text-xs font-semibold text-ink-soft">
            Nobody can knock — you&apos;re {focusBackIn(me.focusUntil, state.now)}.
          </p>
          <Button
            variant="secondary"
            className="w-full"
            disabled={busy}
            onClick={() => void run(() => actions.endFocus())}
          >
            {busy ? "Ending…" : "End focus now"}
          </Button>
        </>
      ) : (
        <>
          <p className="text-xs font-semibold text-ink-soft">
            Quiet time. Knocks are turned away until it&apos;s up.
          </p>
          <div className="flex gap-2">
            {FOCUS_CHOICES.map((minutes) => (
              <Button
                key={minutes}
                variant="secondary"
                className="flex-1"
                disabled={busy}
                onClick={() => void run(() => actions.startFocus(minutes))}
              >
                {minutes} min
              </Button>
            ))}
          </div>
        </>
      )}

      {error && <FormMessage tone="error">{error}</FormMessage>}
    </div>
  );
}
