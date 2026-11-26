"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Hand, Send, X } from "lucide-react";
import { useOffice } from "@/lib/data/react";
import { SAY_MAX } from "@/lib/talk/rules";
import type { Member } from "@/lib/data/types";
import { PookieAvatar } from "@/components/ui/PookieAvatar";
import { Button, inputClass } from "@/components/ui/controls";

/**
 * Everything a knock puts on screen: the request when someone knocks on you,
 * the wait while you knock on them, and the chatbox once you're talking. Only
 * one is ever showing, because there's only one conversation at a time.
 */
export function TalkLayer() {
  const { state, members } = useTalkPeople();
  const talk = state.talk;
  if (!talk) return null;
  const them = members.find((member) => member.id === talk.withId);
  if (!them) return null;

  if (talk.phase === "open") return <ChatBox them={them} lines={talk.lines} />;
  return <TalkNotice them={them} phase={talk.phase} />;
}

/** Small helper so the three views below share one lookup. */
function useTalkPeople() {
  const { state } = useOffice();
  return { state, members: state.members };
}

/** The knock itself: someone at your door, or you waiting at theirs. */
function TalkNotice({ them, phase }: { them: Member; phase: "ringing" | "waiting" | "declined" }) {
  const { actions } = useOffice();
  const [busy, setBusy] = useState(false);

  const answer = async (accept: boolean) => {
    setBusy(true);
    await actions.answerKnock(accept);
    setBusy(false);
  };

  return (
    <div
      data-hud
      role="dialog"
      aria-label={phase === "ringing" ? `${them.displayName} wants to talk` : "Knocking"}
      className="pointer-events-auto w-[min(20rem,calc(100vw-1.5rem))] rounded-card border border-line bg-surface/97 p-4 shadow-lift backdrop-blur"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="flex items-center gap-3">
        <span className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-brand-soft">
          <PookieAvatar avatar={them.avatar} size={38} />
        </span>
        <div className="min-w-0">
          {phase === "ringing" && (
            <p className="font-display text-base font-semibold text-ink">
              <Hand aria-hidden="true" className="mr-1 inline size-4" />
              {them.displayName} wants to talk
            </p>
          )}
          {phase === "waiting" && (
            <p className="font-display text-base font-semibold text-ink">
              Knocking on {them.displayName}…
            </p>
          )}
          {phase === "declined" && (
            <p className="font-display text-base font-semibold text-ink">
              {them.displayName} said not now
            </p>
          )}
          <p className="text-xs font-semibold text-ink-soft">
            {phase === "ringing"
              ? "A quick chat, right here."
              : phase === "waiting"
                ? "Waiting for them to answer."
                : "Try again a bit later."}
          </p>
        </div>
      </div>

      <div className="mt-3 flex gap-2">
        {phase === "ringing" ? (
          <>
            <Button className="flex-1" disabled={busy} onClick={() => void answer(true)}>
              Accept
            </Button>
            <Button
              variant="secondary"
              className="flex-1"
              disabled={busy}
              onClick={() => void answer(false)}
            >
              Not now
            </Button>
          </>
        ) : (
          <Button variant="secondary" className="w-full" onClick={() => void actions.endTalk()}>
            {phase === "waiting" ? "Cancel" : "OK"}
          </Button>
        )}
      </div>
    </div>
  );
}

/** The conversation: their lines on the left, yours on the right. */
function ChatBox({ them, lines }: { them: Member; lines: readonly { id: string; from: string; text: string }[] }) {
  const { state, actions } = useOffice();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);

  // Keep the newest line in view as the conversation grows.
  useEffect(() => {
    const node = scroller.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [lines.length]);

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim() || sending) return;
    setSending(true);
    const result = await actions.say(text);
    setSending(false);
    if (result.ok) setText("");
  };

  return (
    <div
      data-hud
      role="dialog"
      aria-label={`Chat with ${them.displayName}`}
      className="pointer-events-auto flex h-[min(26rem,60vh)] w-[min(22rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-card border border-line bg-surface/97 shadow-lift backdrop-blur"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-brand-soft">
          <PookieAvatar avatar={them.avatar} size={28} />
        </span>
        <p className="min-w-0 flex-1 truncate text-sm font-bold text-ink">{them.displayName}</p>
        <button
          type="button"
          aria-label="End chat"
          onClick={() => void actions.endTalk()}
          className="inline-flex size-8 shrink-0 items-center justify-center rounded-full text-ink-soft hover:bg-sunken hover:text-ink"
        >
          <X aria-hidden="true" className="size-4" />
        </button>
      </div>

      <div ref={scroller} className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-3 py-3">
        {lines.length === 0 && (
          <p className="my-auto text-center text-sm font-semibold text-ink-soft">
            You&apos;re connected. Say hello!
          </p>
        )}
        {lines.map((line) => {
          const mine = line.from === state.currentUserId;
          return (
            <p
              key={line.id}
              className={`max-w-[85%] rounded-2xl px-3 py-1.5 text-sm font-semibold break-words ${
                mine ? "self-end bg-brand text-white" : "self-start bg-sunken text-ink"
              }`}
            >
              {line.text}
            </p>
          );
        })}
      </div>

      <form onSubmit={send} className="flex gap-2 border-t border-line p-2">
        <input
          type="text"
          value={text}
          maxLength={SAY_MAX}
          autoComplete="off"
          aria-label={`Message to ${them.displayName}`}
          placeholder="Say something…"
          onChange={(event) => setText(event.target.value)}
          className={`${inputClass} min-w-0 flex-1`}
        />
        <Button type="submit" aria-label="Send" className="shrink-0" disabled={!text.trim() || sending}>
          <Send aria-hidden="true" className="size-4" />
        </Button>
      </form>
    </div>
  );
}
