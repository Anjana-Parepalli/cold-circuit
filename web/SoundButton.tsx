import { useState } from "react";
import { saveSound, savedSound } from "./saved.ts";
import { play, setSound } from "./sound.ts";

/** Turns all sounds on or off, and remembers it on this device. */
export function SoundButton() {
  const [on, setOn] = useState(savedSound);
  const flip = () => { setOn(!on); setSound(!on); saveSound(!on); if (!on) play([{ sound: "turn", gain: 1, wait: 0 }]); };
  return <button type="button" className="sound" aria-label="Sound" aria-pressed={on} title={on ? "Turn sound off" : "Turn sound on"} onClick={flip}>
    <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true"><path d="M2 8h4l5-4.5v15L6 14H2z" />{on ? <path className="line" d="M14 7.5q2.6 3.5 0 7M17 5q4.6 6 0 12" /> : <path className="line" d="M14 8l6 6M20 8l-6 6" />}</svg>
  </button>;
}
