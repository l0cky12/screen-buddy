"use client";

import Image from "next/image";
import type { CSSProperties } from "react";
import { Camera, Expand, Eye, EyeOff } from "lucide-react";
import { lessons } from "@screen-buddy/annotations/demo";
import { Overlay } from "@screen-buddy/ui";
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
  return (
    <div className="stage" data-controls-below={separateControls} data-expanded={!expand}>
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
        {canMark && (
          <button
            type="button"
            className="pick-point"
            aria-label="Mark a spot on this screenshot"
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              mark(
                event.detail
                  ? {
                      x: (event.clientX - rect.x) / rect.width,
                      y: (event.clientY - rect.y) / rect.height,
                    }
                  : { x: 0.5, y: 0.5 },
              );
            }}
          />
        )}
        {!hidden && !pending && marks.length > 0 && (
          <Overlay key={reply?.question} annotations={marks} />
        )}
        {canMark && focus && !reply && (
          <span
            className="focus-ring"
            style={{ left: focus.x * 100 + "%", top: focus.y * 100 + "%" }}
          />
        )}
      </div>
      {marks.length > 0 && !pending && (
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
      )}
      {expand && (
        <button
          type="button"
          className="stage-button expand"
          onClick={expand}
          aria-label="Expand image"
          title="Expand image"
        >
          <Expand size={17} />
        </button>
      )}
    </div>
  );
}
