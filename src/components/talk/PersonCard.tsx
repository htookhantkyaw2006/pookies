"use client";

import { useState } from "react";
import { Hand, X } from "lucide-react";
import { useOffice } from "@/lib/data/react";
import { getWorldEngine } from "@/lib/world/instance";
import { focusBackIn } from "@/lib/presence/focus";
import { knockVerdict } from "@/lib/talk/rules";
import type { RoomMember } from "@/lib/presence/derive";
import { STATUS_META } from "@/components/ui/status";
import { PookieAvatar } from "@/components/ui/PookieAvatar";
import { Button, FormMessage } from "@/components/ui/controls";

/**
 * What you get when you tap someone on the map: who they are, how they're
 * doing, and whether you can knock. Focus time is the only status that says no.
 */
export function PersonCard({ person, onClose }: { person: RoomMember; onClose: () => void }) {
  const { state, actions } = useOffice();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const meta = STATUS_META[person.presence.status];
  const Icon = meta.icon;

  const verdict = knockVerdict({
    status: person.presence.status,
    isYou: person.isYou,
    alreadyTalking: state.talk !== null,
  });

  const knock = async () => {
    setBusy(true);
    setError(null);
    const result = await actions.knock(person.member.id);
    setBusy(false);
    if (result.ok) onClose();
    else setError(result.error);
  };

  return (
    <div
      data-hud
      role="dialog"
      aria-label={`${person.member.displayName}`}
      className="pointer-events-auto w-[min(20rem,calc(100vw-1.5rem))] rounded-card border border-line bg-surface/97 p-4 shadow-lift backdrop-blur"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="flex items-start gap-3">
        <span className="inline-flex size-12 shrink-0 items-center justify-center rounded-full bg-brand-soft">
          <PookieAvatar avatar={person.member.avatar} size={42} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-display text-lg font-semibold text-ink">
            {person.member.displayName}
          </p>
          <span className={`inline-flex items-center gap-1 text-xs font-bold ${meta.ink}`}>
            <Icon aria-hidden="true" className="size-3.5" strokeWidth={2.5} />
            {meta.label}
            {person.presence.status === "focus" && person.presence.focusUntil
              ? ` · ${focusBackIn(person.presence.focusUntil, state.now)}`
              : ""}
          </span>
          {person.presence.note && (
            <p className="mt-1 truncate text-sm font-semibold text-ink-soft">{person.presence.note}</p>
          )}
        </div>
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="inline-flex size-8 shrink-0 items-center justify-center rounded-full text-ink-soft hover:bg-sunken hover:text-ink"
        >
          <X aria-hidden="true" className="size-4" />
        </button>
      </div>

      <div className="mt-3 flex flex-col gap-2">
        {verdict.kind === "no" ? (
          <p className="rounded-xl bg-sunken px-3 py-2 text-sm font-semibold text-ink-soft">
            {verdict.reason === "focus"
              ? `In focus time — ${focusBackIn(person.presence.focusUntil, state.now) || "back shortly"}.`
              : verdict.reason === "offline"
                ? "Not in the office right now."
                : verdict.reason === "already"
                  ? "Finish your conversation first."
                  : "This is you."}
          </p>
        ) : (
          <Button className="w-full" disabled={busy} onClick={() => void knock()}>
            <Hand aria-hidden="true" className="size-4" />
            {busy ? "Knocking…" : verdict.kind === "open" ? "Say hello" : "Knock to talk"}
          </Button>
        )}

        <Button
          variant="secondary"
          className="w-full"
          onClick={() => {
            getWorldEngine().walkToEntity(person.member.id);
            onClose();
          }}
        >
          Walk over
        </Button>

        {error && <FormMessage tone="error">{error}</FormMessage>}
      </div>
    </div>
  );
}
