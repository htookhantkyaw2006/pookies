"use client";

import { useState } from "react";
import { TriangleAlert } from "lucide-react";
import { useOffice, useSession } from "@/lib/data/react";
import { cleanCode } from "@/lib/data/rules";
import { Button, Card, FormMessage, inputClass } from "@/components/ui/controls";

/**
 * Admin only: close the whole office. Everyone is dropped to the lobby and the
 * office, its check-ins, scores and photos are gone for good. To avoid an
 * accident, the admin types the office code to confirm.
 */
export function DeleteOfficeCard() {
  const { state } = useOffice();
  const session = useSession();
  const code = state.workspace.code ?? "";
  const [arming, setArming] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const matches = cleanCode(typed) === code;

  const close = async () => {
    if (!matches) return;
    setBusy(true);
    setError(null);
    const result = await session.deleteOffice();
    // On success the office vanishes and this screen goes with it, so only
    // a failure lands back here.
    if (!result.ok) {
      setError(result.error);
      setBusy(false);
    }
  };

  return (
    <Card className="border-danger/40 p-4 sm:p-6">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-danger/10 text-danger">
          <TriangleAlert aria-hidden="true" className="size-5" />
        </span>
        <div className="min-w-0">
          <h2 className="text-xl font-semibold text-ink">Close this office</h2>
          <p className="mt-1 text-[15px] font-semibold text-ink-soft">
            The office and everything in it — everyone&apos;s check-ins, scores and photos — is
            deleted for good, and everyone here is sent back to the lobby. The code{" "}
            <span className="font-mono font-bold tracking-[0.15em] text-ink">{code}</span> stops
            working. This can&apos;t be undone.
          </p>
        </div>
      </div>

      {!arming ? (
        <div className="mt-4">
          <Button variant="danger" onClick={() => setArming(true)}>
            Close office…
          </Button>
        </div>
      ) : (
        <div className="mt-4 flex flex-col gap-3 rounded-2xl bg-danger/5 p-4">
          <label htmlFor="confirm-code" className="text-sm font-bold text-ink">
            Type the office code <span className="font-mono tracking-[0.15em]">{code}</span> to confirm
          </label>
          <input
            id="confirm-code"
            type="text"
            value={typed}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder={code}
            onChange={(event) => setTyped(event.target.value)}
            className={`${inputClass} text-center font-mono text-lg font-bold tracking-[0.3em] uppercase`}
          />
          <div className="flex flex-col gap-2 sm:flex-row-reverse">
            <Button
              variant="danger"
              className="shrink-0"
              disabled={!matches || busy}
              onClick={() => void close()}
            >
              {busy ? "Closing…" : "Close office for good"}
            </Button>
            <Button
              variant="secondary"
              className="shrink-0"
              disabled={busy}
              onClick={() => {
                setArming(false);
                setTyped("");
                setError(null);
              }}
            >
              Keep it
            </Button>
          </div>
          {error && <FormMessage tone="error">{error}</FormMessage>}
        </div>
      )}
    </Card>
  );
}
