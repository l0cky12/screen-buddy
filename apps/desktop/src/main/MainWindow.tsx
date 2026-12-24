import { useEffect, useEffectEvent } from "react";
import { PictureInPicture2 } from "lucide-react";
import type { SampleId } from "@screen-buddy/annotations/demo";
import { Buddy, Study, useStudy } from "@screen-buddy/ui";
import { DesktopSettings } from "../DesktopSettings";
import * as native from "../native";
import { ShortcutHint } from "../ShortcutHint";
import { useDesktop } from "../useDesktop";

// The website serves these from its public folder. Here they are bundled.
const samples = import.meta.glob<string>("../../../web/public/samples/*.webp", {
  eager: true,
  query: "?url",
  import: "default",
});
const sampleUrl = (id: SampleId) => samples[`../../../web/public/samples/${id}.webp`]!;

const capture = () => native.captureScreen().then(native.toCapture);

export function MainWindow() {
  const desktop = useDesktop();
  const study = useStudy({
    provider: desktop.provider,
    sampleUrl,
    explain: native.explain,
    capture,
    listen: native.listen,
  });
  const receive = useEffectEvent(({ screenshot, reply }: native.Handover) =>
    study.open(native.toCapture(screenshot), reply),
  );
  const closed = useEffectEvent(() => study.interrupt());
  useEffect(() => {
    const stops = [native.onHandover((next) => receive(next)), native.onMainClosed(() => closed())];
    return () => stops.forEach((stop) => stop());
  }, []);
  return (
    <main className="buddy-window">
      <header className="window-bar">
        <h1>
          <Buddy size={32} />
          Screen Buddy
        </h1>
        <ShortcutHint available={desktop.shortcut} />
        <button
          type="button"
          className="settings-button"
          aria-pressed={desktop.pill}
          title={desktop.pill ? "Hide the floating pill" : "Show the floating pill"}
          onClick={() => void native.setPillVisible(!desktop.pill)}
        >
          <PictureInPicture2 size={15} />
          Floating pill
        </button>
      </header>
      <Study
        study={study}
        settings={(close) => (
          <DesktopSettings desktop={desktop} interrupt={study.interrupt} close={close} />
        )}
      />
    </main>
  );
}
