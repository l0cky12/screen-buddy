"use client";

import Image from "next/image";
import type { CSSProperties } from "react";
import { Camera, Expand, Eye, EyeOff, Trash2 } from "lucide-react";
import { lessons } from "@screen-buddy/annotations/demo";
import { Overlay, SpotPicker } from "@screen-buddy/ui";
import { ZoomView } from "./ZoomView";
import { imageUrl, type StudyState } from "./useStudy";

export function Screen({ study, expand }: { study: StudyState; expand?: () => void }) {
  const { source, reply, pending, hidden, setHidden, mark, focus, connection, video, capture } =
    study;
  if (source.kind === "live")
    return (
      <div className="stage live">
        <video ref={video} muted autoPlay playsInline aria-label="Live screen preview" />
        <button type="button" onClick={capture} className="freeze sb-secondary">
          <Camera size={18} />
          Capture frame
        </button>
      </div>
    );

  const { width, height } = source.kind === "sample" ? { width: 1440, height: 900 } : source;
  const alt = source.kind === "sample" ? lessons[source.id].alt : source.name;
  const marks = reply?.explanation.annotations.filter((mark) => mark.type !== "model3d") ?? [];
  const canMark = source.kind === "image" && connection.provider === "demo" && !pending;
  const toggle = hidden ? "Show marks" : "Hide marks";
  const separateControls = source.kind === "image" || (reply && reply.mode !== "demo");
  const picture = (
    <div className="picture" style={{ "--ratio": width / height } as CSSProperties}>
      <Image
        unoptimized
        src={imageUrl(source)}
        width={width}
        height={height}
        alt={alt}
        draggable={false}
        loading="eager"
      />
      {canMark && <SpotPicker point={focus} preview={!reply} mark={mark} />}
      {!hidden && !pending && marks.length > 0 && (
        <Overlay key={reply?.question} annotations={marks} />
      )}
    </div>
  );
  const visibility = marks.length > 0 && !pending && (
    <button
      type="button"
      className="stage-button toggle"
      onClick={() => setHidden(!hidden)}
      aria-pressed={!hidden}
      title={toggle}
    >
      {hidden ? <EyeOff size={16} /> : <Eye size={16} />}
      {toggle}
    </button>
  );
  if (!expand) return <ZoomView toggle={visibility}>{picture}</ZoomView>;
  return (
    <div className="stage" data-controls-below={separateControls}>
      {picture}
      {visibility}
      {source.kind === "image" && (
        <button type="button" className="stage-button discard" onClick={study.discard}>
          <Trash2 size={15} /> Clear image
        </button>
      )}
      <button
        type="button"
        className="stage-button expand"
        onClick={expand}
        aria-label="Expand image"
        title="Expand image"
      >
        <Expand size={17} />
      </button>
    </div>
  );
}
