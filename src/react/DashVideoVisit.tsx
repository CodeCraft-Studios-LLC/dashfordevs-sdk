/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 *
 * The DashVideoVisit component: lets a guest join an organization's meeting on the business's own site
 * (such as a telehealth visit) after giving a name and agreeing to the site's policies.
 */

/**
 * <DashVideoVisit>: a guest joins one of the organization's meetings on this site - a telehealth visit on a
 * clinic's own website, say - instead of following a dashfordevs.com link (2026-11-29).
 *
 *   import * as ChimeSDK from "amazon-chime-sdk-js";
 *   <DashVideoVisit client={dash} code="abc-defg-hij" token={guestToken} chime={ChimeSDK}
 *     sitePolicies={[{ label: "Our privacy policy", url: "https://clinic.example/privacy" }]} />
 *
 * Steps: the visit's title and host; the guest's name and their agreement to the site's policies and
 * DashForDevs' privacy policy and terms (nothing happens before it); then the room - tiles, microphone, camera,
 * leave. `chime` is amazon-chime-sdk-js, which the site installs and passes in (an optional peer dependency:
 * sites without video never download it). Video and audio go between the browser and Amazon Chime; nothing is
 * recorded. Inline styles only, so it looks right on any site; set `accent` to the brand colour.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import type { DashClient } from "../client.js";
import type { MeetingPreview, MeetingSeat } from "../services/meetings.js";

export type ChimeSDKLike = Record<string, any>;

export interface DashVideoVisitProps {
  client: DashClient;
  /** The meeting's code, like "abc-defg-hij". */
  code: string;
  /** The meeting's guest-link token. */
  token: string;
  /** amazon-chime-sdk-js (`import * as ChimeSDK from "amazon-chime-sdk-js"`). */
  chime: ChimeSDKLike;
  /** The site's own policies, shown beside DashForDevs' and recorded with the guest's agreement (https). */
  sitePolicies?: { label: string; url: string }[];
  accent?: string;
  onLeave?: () => void;
  className?: string;
  style?: React.CSSProperties;
}

type Tile = { tileId: number; attendeeId: string; local: boolean };
type Step =
  | { kind: "loading" }
  | { kind: "consent"; visit: MeetingPreview }
  | { kind: "joining"; visit: MeetingPreview }
  | { kind: "in"; visit: MeetingPreview }
  | { kind: "over"; message: string; again: boolean }
  | { kind: "error"; message: string };

const font = "system-ui, -apple-system, Segoe UI, Roboto, sans-serif";
const box: React.CSSProperties = { fontFamily: font, color: "#f4f4f5", background: "#09090b", borderRadius: 16,
  padding: 20, boxSizing: "border-box", width: "100%" };
const link: React.CSSProperties = { color: "inherit", textDecoration: "underline", textUnderlineOffset: 2 };

function button(accent: string, enabled = true): React.CSSProperties {
  return { background: accent, color: "#fff", border: 0, borderRadius: 999, padding: "10px 18px", fontSize: 15,
    fontWeight: 600, cursor: enabled ? "pointer" : "default", opacity: enabled ? 1 : 0.5 };
}

function round(on: boolean): React.CSSProperties {
  return { background: on ? "rgba(255,255,255,.14)" : "#dc2626", color: "#fff", border: 0, borderRadius: 999,
    padding: "10px 14px", fontSize: 14, cursor: "pointer" };
}

function errorText(error: unknown): string {
  return error instanceof Error && error.message ? error.message : "Something went wrong. Try again.";
}

export function DashVideoVisit({ client, code, token, chime, sitePolicies = [], accent = "#2563eb", onLeave,
                                  className, style }: DashVideoVisitProps) {
  const [step, setStep] = useState<Step>({ kind: "loading" });
  const [round_, setRound] = useState(0);
  const [name, setName] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [tiles, setTiles] = useState<Tile[]>([]);
  const [people, setPeople] = useState<Record<string, string>>({});
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const av = useRef<any>(null);
  const seat = useRef<MeetingSeat | null>(null);
  const audio = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    let live = true;
    client.meetings.preview(code, token).then(
      (visit) => live && setStep(visit.status === "ended"
        ? { kind: "over", message: "This visit has ended.", again: false } : { kind: "consent", visit }),
      (error) => live && setStep({ kind: "error", message: errorText(error) }),
    );
    return () => {
      live = false;
    };
  }, [client, code, token, round_]);

  const close = useCallback(async (message: string, again: boolean) => {
    const current = av.current;
    av.current = null;
    if (current) {
      try {
        current.stopLocalVideoTile();
        current.stop();
        await current.stopVideoInput();
        await current.stopAudioInput();
      } catch {
        /* the browser already let go */
      }
    }
    const mine = seat.current;
    seat.current = null;
    if (mine) await client.meetings.leave(code, mine.seat).catch(() => undefined);
    setTiles([]);
    setStep({ kind: "over", message, again });
  }, [client, code]);

  // Names for the tiles while in the room; asking also tells DashForDevs the seat is still there.
  useEffect(() => {
    if (step.kind !== "in") return;
    let live = true;
    const ask = () => {
      const mine = seat.current;
      if (mine) client.meetings.roster(code, mine.seat).then((r) => live && setPeople(r.people), () => undefined);
    };
    ask();
    const timer = window.setInterval(ask, 8000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [step.kind, client, code]);

  // Leaving the page leaves the visit.
  useEffect(() => {
    const away = () => {
      // Best effort: if this never arrives, the seat closes a minute after its roster stops asking.
      const mine = seat.current;
      if (mine) void client.meetings.leave(code, mine.seat).catch(() => undefined);
    };
    window.addEventListener("pagehide", away);
    return () => window.removeEventListener("pagehide", away);
  }, [client, code]);

  async function join(visit: MeetingPreview) {
    setStep({ kind: "joining", visit });
    try {
      const taken = await client.meetings.join(code, token, {
        name,
        consent: { privacy: true, terms: true, site_policies: sitePolicies.map((p) => p.url) },
      });
      seat.current = taken;
      const logger = new chime.ConsoleLogger("dash-visit", chime.LogLevel.WARN);
      const devices = new chime.DefaultDeviceController(logger);
      const session = new chime.DefaultMeetingSession(
        new chime.MeetingSessionConfiguration(taken.meeting, taken.attendee), logger, devices);
      const audioVideo = session.audioVideo;
      av.current = audioVideo;
      audioVideo.addObserver({
        videoTileDidUpdate: (t: any) => {
          if (!t.tileId || !t.boundAttendeeId || t.isContent) return;
          setTiles((list) => [...list.filter((x) => x.tileId !== t.tileId),
            { tileId: t.tileId, attendeeId: t.boundAttendeeId, local: t.localTile }]);
        },
        videoTileWasRemoved: (tileId: number) => setTiles((list) => list.filter((x) => x.tileId !== tileId)),
        audioVideoDidStop: (status: any) => {
          if (!av.current) return;
          const ended = status.statusCode() === chime.MeetingSessionStatusCode.MeetingEnded;
          void close(ended ? "The visit has ended." : "The connection dropped.", !ended);
        },
      });
      const mics = await audioVideo.listAudioInputDevices();
      if (mics[0]) await audioVideo.startAudioInput(mics[0].deviceId);
      if (audio.current) await audioVideo.bindAudioElement(audio.current);
      audioVideo.start();
      const cams = await audioVideo.listVideoInputDevices();
      if (cams[0]) {
        await audioVideo.startVideoInput(cams[0].deviceId);
        audioVideo.startLocalVideoTile();
      } else {
        setCamOn(false);
      }
      setStep({ kind: "in", visit });
    } catch (error) {
      await close(errorText(error), true);
    }
  }

  function toggleMic() {
    const next = !micOn;
    setMicOn(next);
    if (next) av.current?.realtimeUnmuteLocalAudio();
    else av.current?.realtimeMuteLocalAudio();
  }

  async function toggleCam() {
    const next = !camOn;
    setCamOn(next);
    if (!av.current) return;
    if (!next) {
      av.current.stopLocalVideoTile();
      await av.current.stopVideoInput();
      return;
    }
    const cams = await av.current.listVideoInputDevices();
    if (cams[0]) {
      await av.current.startVideoInput(cams[0].deviceId);
      av.current.startLocalVideoTile();
    } else {
      setCamOn(false);
    }
  }

  const outer: React.CSSProperties = { ...box, ...style };
  return (
    <div className={className} style={step.kind === "in" ? { ...outer, padding: 12 } : outer}>
      {view()}
      <audio ref={audio} style={{ display: "none" }} />
    </div>
  );

  function view(): React.ReactNode {
  if (step.kind === "loading") return <p style={{ margin: 0 }}>Loading the visit…</p>;
  if (step.kind === "error") return <p style={{ margin: 0 }} role="alert">{step.message}</p>;
  if (step.kind === "over") {
    return (
      <>
        <p style={{ margin: "0 0 12px" }}>{step.message}</p>
        {step.again ? (
          <button type="button" style={button(accent)} onClick={() => {
            setStep({ kind: "loading" });
            setRound((n) => n + 1);
          }}>Join again</button>
        ) : onLeave ? (
          <button type="button" style={button(accent)} onClick={onLeave}>Done</button>
        ) : null}
      </>
    );
  }

  const visit = step.visit;
  if (step.kind === "consent" || step.kind === "joining") {
    const ready = name.trim().length > 0 && agreed && step.kind === "consent";
    return (
      <>
        <h2 style={{ margin: 0, fontSize: 22 }}>{visit.title}</h2>
        {visit.host_name && <p style={{ margin: "4px 0 16px", opacity: 0.7 }}>With {visit.host_name}</p>}
        <label style={{ display: "block", fontSize: 14, fontWeight: 600, marginBottom: 6 }} htmlFor={`dash-visit-name-${code}`}>
          Your name
        </label>
        <input id={`dash-visit-name-${code}`} value={name} maxLength={60} autoComplete="name"
          onChange={(e) => setName(e.target.value)} placeholder="What the others will see"
          style={{ width: "100%", boxSizing: "border-box", padding: "10px 14px", borderRadius: 999, fontSize: 15,
            border: "1px solid rgba(255,255,255,.2)", background: "rgba(255,255,255,.06)", color: "inherit" }} />
        <label style={{ display: "flex", gap: 10, alignItems: "flex-start", margin: "16px 0", fontSize: 14, lineHeight: 1.5 }}>
          <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} style={{ marginTop: 4 }} />
          <span>
            I agree to{" "}
            {sitePolicies.map((p, i) => (
              <React.Fragment key={p.url}>
                <a href={p.url} target="_blank" rel="noopener noreferrer" style={link}>{p.label}</a>
                {i < sitePolicies.length - 1 ? ", " : ", "}
              </React.Fragment>
            ))}
            DashForDevs&apos;{" "}
            <a href={visit.policies.privacy} target="_blank" rel="noopener noreferrer" style={link}>privacy policy</a>
            {" "}and{" "}
            <a href={visit.policies.terms} target="_blank" rel="noopener noreferrer" style={link}>terms</a>.
            {" "}Video and audio go to Amazon Chime and the visit is not recorded.
          </span>
        </label>
        <button type="button" style={button(accent, ready)} disabled={!ready} onClick={() => void join(visit)}>
          {step.kind === "joining" ? "Joining…" : "Join the visit"}
        </button>
      </>
    );
  }

  return (
    <>
      <div style={{ display: "grid", gap: 8, gridTemplateColumns: tiles.length > 1 ? "repeat(auto-fit, minmax(240px, 1fr))" : "1fr" }}>
        {tiles.length === 0 && <div style={{ padding: 40, textAlign: "center", opacity: 0.7 }}>Waiting for video…</div>}
        {tiles.map((t) => (
          <div key={t.tileId} style={{ position: "relative", aspectRatio: "16 / 9", background: "#18181b", borderRadius: 12, overflow: "hidden" }}>
            <video autoPlay playsInline muted style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover",
              transform: t.local ? "scaleX(-1)" : undefined }}
              ref={(el) => { if (el && av.current) av.current.bindVideoElement(t.tileId, el); }} />
            <span style={{ position: "absolute", left: 8, bottom: 8, background: "rgba(0,0,0,.55)", borderRadius: 999,
              padding: "3px 10px", fontSize: 12 }}>
              {t.local ? "You" : people[t.attendeeId] ?? "Guest"}
            </span>
          </div>
        ))}
      </div>
      <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap", marginTop: 12 }}>
        <button type="button" style={round(micOn)} onClick={toggleMic} aria-pressed={!micOn}>
          {micOn ? "Mute" : "Unmute"}
        </button>
        <button type="button" style={round(camOn)} onClick={() => void toggleCam()} aria-pressed={!camOn}>
          {camOn ? "Stop camera" : "Start camera"}
        </button>
        <button type="button" style={{ ...round(false) }} onClick={() => void close("You left the visit.", true)}>
          Leave
        </button>
      </div>
    </>
  );
  }
}
