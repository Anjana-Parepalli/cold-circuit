import type { Config } from "../engine/config.ts";
import type { GameState } from "../engine/state.ts";
import { LESSONS } from "./tutorial.ts";

interface Props { step: number; waiting: boolean; state: GameState; cfg: Config; onNext: () => void; onStop: () => void; onLeave: () => void }

/** The tutorial's voice: one lesson at a time, across the top of all panes. */
export function Coach({ step, waiting, state, cfg, onNext, onStop, onLeave }: Props) {
  const lesson = LESSONS[step], last = step === LESSONS.length - 1, before = LESSONS[step - 1];
  return <section className="coach" aria-label="Tutorial">
    <span className="step">{step + 1}<small> of {LESSONS.length}</small></span>
    <div aria-live="polite">{waiting ? <><h2>The rivals answer</h2><p>{before?.after ?? "Every rival takes one action."}</p></>
      : <><h2>{lesson.title}</h2><p>{typeof lesson.text === "string" ? lesson.text : lesson.text(state, cfg)}</p></>}</div>
    <div className="buttons">
      {last && !waiting ? <><button type="button" className="primary" autoFocus onClick={onStop}>Keep playing this match</button><button type="button" onClick={onLeave}>Back to the start</button></>
        : <>{!waiting && !lesson.want && !lesson.look && <button key={step} type="button" className="primary" autoFocus onClick={onNext}>Next</button>}<button type="button" onClick={onStop}>Skip tutorial</button></>}
    </div>
  </section>;
}
