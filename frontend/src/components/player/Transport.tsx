import { useState } from 'react';
import { fmtAgo, fmtDate, fmtTime, fromLocalInput, toLocalInput } from '../../lib/time';
import { Button } from '../ui/Button';
import { cx } from '../ui/cx';
import { PauseIcon, PlayIcon } from '../ui/icons';
import { FieldInline, Input } from '../ui/Input';
import { useToast } from '../ui/Toast';

interface Props {
  playing: boolean;
  buffering: boolean;
  atLiveEdge: boolean;
  isLive: boolean;
  cursorMs: number;
  lastEndMs: number | null;
  onTogglePlay: () => void;
  onStep: (deltaMs: number) => void;
  onLive: () => void;
  onGoto: (ms: number) => void;
}

const STEP_MS = 30_000;

/** Play/pause, ±30 s, wall-clock cursor, LIVE, and "go to date". */
export function Transport(p: Props) {
  const toast = useToast();
  const [gotoValue, setGotoValue] = useState('');

  let sub = fmtDate(p.cursorMs);
  if (p.atLiveEdge) sub += ' · live';
  else if (p.isLive) sub += ` · ${fmtAgo(Date.now() - p.cursorMs)} behind now`;
  else if (p.lastEndMs != null) sub += ` · recording ended ${fmtTime(p.lastEndMs)}`;
  if (p.buffering) sub += ' · buffering…';

  const submitGoto = () => {
    const ms = fromLocalInput(gotoValue);
    if (Number.isNaN(ms)) return toast('Pick a date and time first.', 'warn');
    if (ms > Date.now()) return toast('That time is in the future.', 'warn');
    p.onGoto(ms);
  };

  return (
    <div className="transport">
      <Button onClick={() => p.onStep(-STEP_MS)} title="Back 30 seconds">
        −30 s
      </Button>
      <Button
        variant="primary"
        className={cx('play', p.playing && 'playing')}
        aria-label={p.playing ? 'Pause' : 'Play'}
        onClick={p.onTogglePlay}
      >
        {p.playing ? <PauseIcon /> : <PlayIcon />}
      </Button>
      <Button onClick={() => p.onStep(STEP_MS)} title="Forward 30 seconds">
        +30 s
      </Button>

      <div className="clock" aria-live="off">
        <div className="clock-time">{fmtTime(p.cursorMs)}</div>
        <div className="clock-sub muted">{sub}</div>
      </div>

      <Button
        className={cx('live-btn', p.atLiveEdge && 'on')}
        disabled={!p.isLive}
        onClick={p.onLive}
        title={p.isLive ? 'Jump to live edge' : 'Stream is not live'}
      >
        <span className="live-dot" aria-hidden="true" />
        LIVE
      </Button>

      <div className="spacer" />

      <form
        className="goto"
        onSubmit={(e) => {
          e.preventDefault();
          submitGoto();
        }}
      >
        <FieldInline label="Go to date">
          <Input
            type="datetime-local"
            step={1}
            max={toLocalInput(Date.now())}
            value={gotoValue}
            onChange={(e) => setGotoValue(e.target.value)}
          />
        </FieldInline>
        <Button type="submit">Place cursor</Button>
      </form>
    </div>
  );
}
