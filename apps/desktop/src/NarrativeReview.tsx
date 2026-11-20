import { useEffect, useMemo, useRef, useState } from "react";
import { bridgeRequest, isNative } from "./bridge";
import {
  advanceNarrativePlayhead,
  captionAt,
  isNarrativeVariantApproved,
  narrativeDecisionScope,
  narrativeActionMatches,
  narrativeVariantIds,
  parseNarrativeCaptions,
  seekNarrativePlayers,
} from "./narrative-review-model";
import type {
  NarrativeReviewData,
  NarrativeVariantId,
} from "./narrative-review-model";
import "./narrative-review.css";

const labels = { classic: "Classic", character: "Character", hybrid: "Hybrid" };
function NarrativeCaptionTrack({ text }: { text: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    // WebView2 requires tracks to share the page origin. The bridge has already read
    // the selected project's VTT under its file grant.
    const source = URL.createObjectURL(new Blob([text], { type: "text/vtt" }));
    setUrl(source);
    return () => URL.revokeObjectURL(source);
  }, [text]);
  return url ? <track key={url} src={url} kind="subtitles" srcLang="en" label="English" default /> : null;
}
function sourceLink(value: string) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export function NarrativeReview({ projectId }: { projectId: string }) {
  const [review, setReview] = useState<NarrativeReviewData>();
  const [selected, setSelected] = useState<NarrativeVariantId>("classic");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [playhead, setPlayhead] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  const [reviewer, setReviewer] = useState("");
  const [scope, setScope] = useState("variant");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const videos = useRef<
    Partial<Record<NarrativeVariantId, HTMLVideoElement | null>>
  >({});
  const head = useRef(0);
  const request = useRef(0);
  const actionEpoch = useRef(0);
  const currentProject = useRef(projectId);
  currentProject.current = projectId;
  const mediaVersion = review?.variants
    .map((variant) =>
      Object.values(variant.formats)
        .map((file) => file.url)
        .join("|"),
    )
    .join("|");
  async function refresh() {
    if (!isNative || !projectId) return;
    const version = ++request.current;
    try {
      const next = await bridgeRequest<NarrativeReviewData>(
        "narrative.review",
        { projectId },
      );
      if (next.projectId !== projectId)
        throw new Error(
          "Narrative review returned a different project. Refresh the selected project.",
        );
      if (version === request.current && currentProject.current === projectId) {
        setReview(next);
        setError("");
      }
    } catch (reason) {
      if (version === request.current && currentProject.current === projectId)
        setError(reason instanceof Error ? reason.message : String(reason));
    }
  }
  useEffect(() => {
    setReview(undefined);
    setBusy(false);
    setSelected("classic");
    setScope("variant");
    setNotes("");
    setError("");
    setMessage("");
    void refresh();
    const interval = window.setInterval(() => void refresh(), 10000);
    return () => {
      ++request.current;
      ++actionEpoch.current;
      window.clearInterval(interval);
    };
  }, [projectId]);
  async function produce(variant?: NarrativeVariantId) {
    if (!projectId || busy || review?.production?.state === "running") return;
    const token = { projectId, epoch: ++actionEpoch.current };
    const active = () =>
      narrativeActionMatches(
        token,
        currentProject.current,
        actionEpoch.current,
      );
    setBusy(true);
    setError("");
    setMessage(
      variant
        ? `Rendering ${labels[variant]}. Refresh to follow its progress.`
        : "Generating three treatments. Refresh to follow branch progress.",
    );
    try {
      await bridgeRequest("narrative.produce", {
        projectId,
        mode: "all",
        ...(variant ? { variant } : {}),
      });
      if (active()) {
        setMessage(
          variant
            ? `${labels[variant]} render finished. Review the current branch states.`
            : "Generation finished. Review each treatment independently.",
        );
        await refresh();
      }
    } catch (reason) {
      if (active()) {
        await refresh();
        if (active())
          setError(reason instanceof Error ? reason.message : String(reason));
      }
    } finally {
      if (active()) setBusy(false);
    }
  }
  useEffect(() => {
    head.current = 0;
    setPlayhead(0);
    setDuration(0);
    setPlaying(false);
  }, [review?.runId]);
  useEffect(() => {
    for (const [id, video] of Object.entries(videos.current))
      if (video) {
        video.muted = id !== selected;
        video.playbackRate = rate;
        if (playing) void video.play().catch(() => setPlaying(false));
        else video.pause();
      }
  }, [playing, selected, rate, mediaVersion]);
  useEffect(() => {
    if (!playing || !duration) return;
    let previous = performance.now();
    let frame = 0;
    const advance = (now: number) => {
      const next = advanceNarrativePlayhead(
        head.current,
        (now - previous) / 1000,
        rate,
        duration,
      );
      previous = now;
      head.current = next.playhead;
      setPlayhead(next.playhead);
      for (const video of Object.values(videos.current))
        if (video && Number.isFinite(video.duration)) {
          const target = Math.min(next.playhead, video.duration);
          if (Math.abs(video.currentTime - target) > 0.2)
            video.currentTime = target;
          if (video.paused && target < video.duration - 0.02)
            void video.play().catch(() => setPlaying(false));
        }
      if (next.ended) setPlaying(false);
      else frame = window.requestAnimationFrame(advance);
    };
    frame = window.requestAnimationFrame(advance);
    return () => window.cancelAnimationFrame(frame);
  }, [playing, rate, duration, mediaVersion]);
  function seek(next: number) {
    head.current = next;
    setPlayhead(next);
    seekNarrativePlayers(
      Object.values(videos.current).filter((video): video is HTMLVideoElement =>
        Boolean(video),
      ),
      next,
    );
  }
  const variant = review?.variants.find((item) => item.id === selected);
  const captions = useMemo(
    () =>
      Object.fromEntries(
        (review?.variants ?? []).map((item) => [
          item.id,
          parseNarrativeCaptions(item.captionText ?? ""),
        ]),
      ),
    [review],
  );
  const ready = variant?.status === "ready";
  const decisions =
    review?.decisions.filter((item) => item.variantId === selected) ?? [];
  const approved = isNarrativeVariantApproved(
    decisions,
    selected,
    variant?.evidenceDigest,
  );
  const producing = busy || review?.production?.state === "running";
  const displayError = error || review?.production?.error;
  async function decide(
    decision: "annotate" | "approve" | "reject" | "promote",
    sceneScope?: string,
  ) {
    if (!variant || !reviewer.trim() || busy) return;
    const token = { projectId, epoch: ++actionEpoch.current };
    const active = () =>
      narrativeActionMatches(
        token,
        currentProject.current,
        actionEpoch.current,
      );
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await bridgeRequest("narrative.decide", {
        projectId,
        variantId: selected,
        reviewer: reviewer.trim(),
        scope: sceneScope ?? narrativeDecisionScope(decision, scope),
        decision,
        notes: notes.trim(),
        evidenceDigest: variant.evidenceDigest,
      });
      if (active()) {
        setMessage(`${labels[selected]}: ${decision} recorded.`);
        setNotes("");
        await refresh();
      }
    } catch (reason) {
      if (active())
        setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (active()) setBusy(false);
    }
  }
  if (!projectId)
    return (
      <p role="status">Select a project to review its narrative variants.</p>
    );
  if (review && review.projectId !== projectId)
    return (
      <p role="status">Loading the selected project's narrative review…</p>
    );
  return (
    <section className="narrative-review tab-content" aria-label="Narrative variant review">
      <header>
        <div>
          <h2>Three narrative treatments</h2>
          <p>
            Classic A2SWE, Character Story and Hybrid share the same project
            evidence. Each treatment has its own outputs, issues and approval.
          </p>
        </div>
        <button
          className="secondary-button"
          disabled={!isNative}
          onClick={() => void refresh()}
        >
          Refresh variants
        </button>
      </header>
      <details className="review-evidence">
        <summary>Authored dialogue</summary>
        <p>Import a Character and Hybrid script linked to this project's section and claim IDs. Render the treatments to apply the script.</p>
        <label>Story JSON <input type="file" accept="application/json,.json" disabled={!isNative || producing} onChange={async event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (!file) return;
          setBusy(true);
          setError("");
          setMessage("");
          try {
            if (file.size > 512_000) throw new Error("Choose a story JSON file under 512 KB.");
            const result = await bridgeRequest<{characterTurns:number;hybridTurns:number}>("narrative.story.import", {projectId, story:JSON.parse(await file.text())});
            setMessage(`Saved ${result.characterTurns} Character turns and ${result.hybridTurns} Hybrid turns.`);
          } catch (reason) {
            setError(reason instanceof Error ? reason.message : String(reason));
          } finally {
            setBusy(false);
          }
        }}/></label>
        <button className="secondary-button" disabled={!isNative || producing} onClick={() => void produce()}>Render treatments</button>
      </details>
      {displayError && (
        <p className="error-banner" role="alert">
          {displayError}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {review?.production && (
        <p role="status">
          {review.production.message}
          {review.production.state === "running"
            ? " Progress refreshes automatically; you can refresh at any time."
            : ""}
        </p>
      )}
      {review?.status === "unproduced" && (
        <div className="narrative-pending" role="status">
          <p>
            No narrative variant set has been produced for this project.
            Existing projects keep the Classic workflow; new projects can
            include character story and hybrid during generation.
          </p>
          <button
            className="primary-button"
            disabled={!isNative || producing}
            onClick={() => void produce()}
          >
            {producing ? "Generating treatments…" : "Generate three treatments"}
          </button>
          <p>
            This is a one-time opt-in for the current project. Its saved
            generation defaults stay unchanged.
          </p>
        </div>
      )}
      {review?.status === "partial" && (
        <div role="status">
          <p>
            This variant set is incomplete. Available Classic artifacts remain
            available while other branches report their own issues.
          </p>
          <button
            className="secondary-button"
            disabled={!isNative || producing}
            onClick={() => void produce()}
          >
            {producing
              ? "Rendering treatments…"
              : "Retry incomplete treatments"}
          </button>
        </div>
      )}
      <div
        className="narrative-tabs"
        role="tablist"
        aria-label="Narrative treatment"
      >
        {narrativeVariantIds.map((id) => {
          const item = review?.variants.find((v) => v.id === id);
          return (
            <button
              key={id}
              role="tab"
              id={`narrative-tab-${id}`}
              aria-selected={selected === id}
              aria-controls={`narrative-panel-${id}`}
              className={selected === id ? "active" : ""}
              onClick={() => {
                setSelected(id);
                setScope("variant");
                setMessage("");
              }}
            >
              {labels[id]} <small>{item?.status ?? "pending"}</small>
            </button>
          );
        })}
      </div>
      <div className="narrative-view-grid">
        <div>
          {narrativeVariantIds.map((id) => {
            const item = review?.variants.find((v) => v.id === id);
            const movie = Object.values(item?.formats ?? {}).find((file) =>
              /\.mp4$/i.test(file.path),
            );
            return (
              <div
                key={id}
                role="tabpanel"
                id={`narrative-panel-${id}`}
                aria-labelledby={`narrative-tab-${id}`}
                hidden={id !== selected}
              >
                {movie?.url ? (
                  <video
                    ref={(element) => {
                      videos.current[id] = element;
                    }}
                    aria-label={`${labels[id]} variant`}
                    src={movie.url}
                    preload="metadata"
                    playsInline
                    onLoadedMetadata={(event) => {
                      const video = event.currentTarget;
                      setDuration((current) =>
                        Math.max(
                          current,
                          Number.isFinite(video.duration) ? video.duration : 0,
                        ),
                      );
                      video.currentTime = Math.min(
                        head.current,
                        video.duration || 0,
                      );
                      video.muted = id !== selected;
                    }}
                  >
                    {item?.captionText && <NarrativeCaptionTrack text={item.captionText} />}
                  </video>
                ) : (
                  <div className="narrative-pending">
                    {item?.issue ??
                      `${labels[id]} video is ${item?.status ?? "not yet produced"}.`}
                  </div>
                )}
                {review?.runId && item && item.status !== "ready" && (
                  <button
                    className="primary-button"
                    disabled={!isNative || producing}
                    onClick={() => void produce(id)}
                  >
                    {producing ? "Rendering…" : `Retry ${labels[id]}`}
                  </button>
                )}
              </div>
            );
          })}
          <div
            className="narrative-playback"
            aria-label="Synchronized variant playback"
          >
            <button
              className="secondary-button"
              disabled={!duration}
              onClick={() => {
                if (!playing && head.current >= duration) seek(0);
                setPlaying((value) => !value);
              }}
            >
              {playing ? "Pause all" : "Play all"}
            </button>
            <input
              aria-label="Shared variant playhead"
              type="range"
              min={0}
              max={duration || 1}
              step={0.05}
              value={Math.min(playhead, duration || 1)}
              onChange={(event) => seek(Number(event.target.value))}
            />
            <output>
              {playhead.toFixed(1)} / {duration.toFixed(1)} s
            </output>
            <select
              aria-label="All variant playback speed"
              value={rate}
              onChange={(event) => setRate(Number(event.target.value))}
            >
              {[0.5, 1, 1.25, 1.5, 2].map((value) => (
                <option key={value} value={value}>
                  {value}×
                </option>
              ))}
            </select>
          </div>
          <div className="narrative-contacts">
            {narrativeVariantIds.map((id) => {
              const item = review?.variants.find((v) => v.id === id);
              return (
                <button
                  key={id}
                  onClick={() => setSelected(id)}
                  aria-label={`Review ${labels[id]} contact sheet`}
                >
                  <strong>{labels[id]}</strong>
                  {item?.contactSheetUrl ? (
                    <img
                      src={item.contactSheetUrl}
                      alt={`${labels[id]} scene contact sheet`}
                    />
                  ) : (
                    <span>Contact sheet not available</span>
                  )}
                </button>
              );
            })}
          </div>
          <section aria-label="Caption comparison">
            <h3>Captions at the shared playhead</h3>
            <div className="narrative-captions">
              {narrativeVariantIds.map((id) => (
                <article key={id}>
                  <h4>{labels[id]}</h4>
                  <p>
                    {captionAt(captions[id] ?? [], playhead) ||
                      "No caption at this time."}
                  </p>
                  <details>
                    <summary>All caption cues</summary>
                    {(captions[id] ?? []).map((cue, i) => (
                      <button key={i} onClick={() => seek(cue.start)}>
                        {cue.start.toFixed(1)}s · {cue.text}
                      </button>
                    ))}
                  </details>
                </article>
              ))}
            </div>
          </section>
        </div>
        <aside className="narrative-inspector">
          <h3>{labels[selected]} evidence and review</h3>
          {variant?.issue && <p role="status">{variant.issue}</p>}
          <details>
            <summary>Evidence snapshot</summary>
            <p>Run {review?.runId ?? "not produced"}</p>
            <p>
              Evidence digest{" "}
              <code>{variant?.evidenceDigest ?? "not available"}</code>
            </p>
            <h4>Claims</h4>
            <ul>
              {variant?.claimIds.map((id) => {
                const claim = variant.claims?.find(
                  (item) => item.claimId === id,
                );
                return (
                  <li key={id}>
                    <strong>{id}</strong>
                    {claim && (
                      <>
                        <p>{claim.text}</p>
                        <small>Evidence: {claim.evidenceIds.join(", ")}</small>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
            <h4>Sources</h4>
            <ul>
              {variant?.sourceIds.map((id) => {
                const source = variant.sources?.find(
                  (item) => item.sourceId === id,
                );
                const url = source && sourceLink(source.canonicalUrl);
                return (
                  <li key={id}>
                    {url ? (
                      <a href={url} target="_blank" rel="noreferrer">
                        {source?.title ?? id}
                      </a>
                    ) : (
                      (source?.title ?? id)
                    )}
                    <small> · {id}</small>
                  </li>
                );
              })}
            </ul>
          </details>
          <details>
            <summary>Variant files and checksums</summary>
            {Object.entries(variant?.formats ?? {}).map(([format, file]) => (
              <p key={format}>
                {file.url ? (
                  <a href={`${file.url}&download=1`} download>
                    {format.toUpperCase()}
                  </a>
                ) : (
                  format.toUpperCase()
                )}{" "}
                · {file.bytes.toLocaleString()} bytes
                <br />
                <code>{file.sha256}</code>
              </p>
            ))}
          </details>
          <label>
            Reviewer
            <input
              aria-label="Narrative reviewer"
              value={reviewer}
              maxLength={150}
              onChange={(event) => setReviewer(event.target.value)}
              placeholder="Your name or reviewer ID"
            />
          </label>
          <label>
            Annotation scope
            {variant?.scenes?.length ? (
              <select
                value={scope}
                onChange={(event) => setScope(event.target.value)}
                aria-label="Narrative review scope"
              >
                <option value="variant">Entire variant</option>
                {variant.scenes.map((scene) => (
                  <option key={scene.sceneId} value={`scene:${scene.sceneId}`}>
                    {scene.sceneId}
                  </option>
                ))}
              </select>
            ) : (
              <input
                aria-label="Narrative review scope"
                value={scope}
                maxLength={160}
                onChange={(event) => setScope(event.target.value)}
                placeholder="variant or scene:scene-id"
              />
            )}
          </label>
          <label>
            Issue annotation or decision notes
            <textarea
              aria-label="Narrative decision notes"
              rows={4}
              maxLength={8000}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
          </label>
          <div className="narrative-decisions">
            <button
              className="secondary-button"
              disabled={
                busy ||
                !reviewer.trim() ||
                !variant?.evidenceDigest ||
                !notes.trim()
              }
              onClick={() => void decide("annotate")}
            >
              Add annotation
            </button>
            {scope.startsWith("scene:") &&
              variant?.scenes?.some(
                (scene) => scope === `scene:${scene.sceneId}`,
              ) && (
                <>
                  <button
                    className="secondary-button"
                    disabled={busy || !reviewer.trim() || !ready}
                    onClick={() => void decide("approve", scope)}
                  >
                    Approve selected scene
                  </button>
                  <button
                    className="secondary-button"
                    disabled={
                      busy || !reviewer.trim() || !variant?.evidenceDigest
                    }
                    onClick={() => void decide("reject", scope)}
                  >
                    Reject selected scene
                  </button>
                </>
              )}
            <button
              className="secondary-button"
              disabled={busy || !reviewer.trim() || !ready}
              onClick={() => void decide("approve")}
            >
              Approve {labels[selected]}
            </button>
            <button
              className="secondary-button"
              disabled={busy || !reviewer.trim() || !variant?.evidenceDigest}
              onClick={() => void decide("reject")}
            >
              Reject {labels[selected]}
            </button>
            <button
              className="primary-button"
              disabled={
                busy ||
                !reviewer.trim() ||
                !ready ||
                !approved ||
                scope !== "variant"
              }
              onClick={() => void decide("promote")}
            >
              Promote {labels[selected]}
            </button>
          </div>
          <h4>Independent decisions</h4>
          {decisions.length ? (
            decisions.map((decision, i) => (
              <article key={`${decision.timestamp ?? i}-${i}`}>
                <strong>
                  {decision.decision} · {decision.scope}
                </strong>
                <p>
                  {decision.reviewer} · {decision.timestamp}
                </p>
                <p>{decision.notes}</p>
              </article>
            ))
          ) : (
            <p>No decisions recorded for this variant.</p>
          )}
        </aside>
      </div>
    </section>
  );
}
