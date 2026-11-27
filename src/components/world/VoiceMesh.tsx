"use client";

import { useEffect } from "react";
import { useOffice, useVoiceTransport } from "@/lib/data/react";
import { getWorldEngine } from "@/lib/world/instance";
import { isFocusing } from "@/lib/presence/focus";
import { latestEntryByUser } from "@/lib/presence/derive";
import { micState, subscribeMic } from "@/lib/voice/mic";
import { connectedPeers, onVoiceSignal, startVoice, stopVoice, syncPeers } from "@/lib/voice/peers";
import { unwatchAll, unwatchLevel, watchLevel } from "@/lib/voice/levels";
import { voiceGroup, type VoicePerson } from "@/lib/voice/rules";
import { zoneAt } from "@/lib/world/map";

/** How often to look at who is in earshot. Often enough to feel immediate. */
const CHECK_MS = 500;
/** The most voice lines at once, so a crowded room doesn't bog the browser down. */
const MAX_LINES = 6;

/**
 * Keeps the voice lines matching where everyone is standing. It draws nothing:
 * it watches positions, works out who should be heard, and opens or closes
 * lines to match.
 */
export function VoiceMesh() {
  const { state } = useOffice();
  const transport = useVoiceTransport();

  useEffect(() => {
    if (!transport.available) return;
    return transport.subscribe((signal) => void onVoiceSignal(signal));
  }, [transport]);

  // Hand the microphone to the connections whenever it is switched on or off.
  useEffect(() => {
    if (!transport.available) return;
    const apply = () => {
      const mic = micState();
      if (mic.on) {
        startVoice(state.currentUserId, mic.stream, transport);
        // Watch your own microphone too, so your name tag rings as you speak.
        watchLevel(state.currentUserId, mic.stream);
      } else {
        stopVoice();
        unwatchLevel(state.currentUserId);
      }
    };
    apply();
    return subscribeMic(apply);
  }, [transport, state.currentUserId]);

  // Re-check who is in earshot on a gentle timer, reading live positions from
  // the engine rather than React state, which only moves when something saves.
  useEffect(() => {
    if (!transport.available) return;
    const tick = () => {
      const mic = micState();
      if (!mic.on) {
        syncPeers([]);
        return;
      }
      const engine = getWorldEngine();
      const latest = latestEntryByUser(state.presence);
      const now = Date.now();

      const read = (id: string): VoicePerson | null => {
        const entity = engine.entities.get(id);
        const seen = latest.get(id);
        if (!entity || !entity.visible || !seen) return null;
        return {
          id,
          x: entity.x,
          y: entity.y,
          voiceOn: id === state.currentUserId ? true : seen.voiceOn,
          focusing: isFocusing(seen.focusUntil, now),
          seated: entity.sitting,
          zone: zoneAt(engine.map, entity.x, entity.y)?.id ?? null,
        };
      };

      const me = read(state.currentUserId);
      if (!me) {
        syncPeers([]);
        return;
      }
      const others = state.members
        .filter((member) => member.id !== state.currentUserId)
        .map((member) => read(member.id))
        .filter((person): person is VoicePerson => person !== null);

      // People already on a line keep the wider reach, so walking the edge of
      // a group doesn't cut in and out.
      syncPeers(voiceGroup(me, others, new Set(connectedPeers()), MAX_LINES));
    };

    tick();
    const timer = window.setInterval(tick, CHECK_MS);
    return () => window.clearInterval(timer);
  }, [transport, state.presence, state.members, state.currentUserId]);

  useEffect(
    () => () => {
      stopVoice();
      unwatchAll();
    },
    [],
  );

  return null;
}
