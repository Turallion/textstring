import { PointerEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';

type Mode = 'idle' | 'drag';
type Pos = { x: number; y: number; w: number };
type Metrics = {
  fontSize: number;
  font: string;
  lineHeight: number;
  rowGap: number;
  letterGap: number;
  radius: number;
  maxLinkRest: number;
};
type Drag = {
  idx: number;
  offsetX: number;
  offsetY: number;
  startX: number;
  startY: number;
  baseUnlocked: number;
};
type Slot = { text: string; pin?: number; x: number };
type RopeLink = { a: number; b: number; rest: number };

type Letter = {
  ch: string;
  w: number;
  x: number;
  y: number;
  ox: number;
  oy: number;
  px: number;
  py: number;
  readingIdx: number;
  locked: boolean;
  pinned: boolean;
  gone: boolean;
};

const TEXT_ROWS: Slot[][] = [
  [
    { text: 'Ethena', pin: 0, x: 0.02 },
    { text: 'Arbitrum', x: 0.28 },
    { text: 'Uniswap', x: 0.54 },
    { text: 'Optimism', x: 0.78 },
  ],
  [
    { text: 'Starknet', x: 0.02 },
    { text: 'Xion Zksync', pin: 0, x: 0.26 },
    { text: 'Lido', x: 0.58 },
    { text: 'Blur', x: 0.83 },
  ],
  [
    { text: 'Jupiter', x: 0.02 },
    { text: 'Dydx', x: 0.30 },
    { text: 'Polymarket', pin: 0, x: 0.48 },
    { text: 'Manta Network', x: 0.82 },
  ],
  [
    { text: 'Celestia', x: 0.02 },
    { text: 'Ens', x: 0.32 },
    { text: 'Eigenlayer', pin: 0, x: 0.49 },
    { text: '1inch', x: 0.84 },
  ],
  [
    { text: 'Pendle', x: 0.02 },
    { text: 'Avalanche', x: 0.28 },
    { text: 'Radiant', pin: 0, x: 0.55 },
    { text: 'Friendtech', x: 0.81 },
  ],
  [
    { text: 'Scroll', x: 0.02 },
    { text: 'Manta', x: 0.31 },
    { text: 'Synapse', x: 0.52 },
    { text: 'Initia', pin: 0, x: 0.75 },
  ],
  [
    { text: 'Space ID', x: 0.02 },
    { text: 'Sui', x: 0.32 },
    { text: 'Sei', x: 0.59 },
    { text: 'Eclipse', pin: 0, x: 0.76 },
  ],
  [
    { text: 'Bluefin', x: 0.02 },
    { text: 'Merlin', x: 0.30 },
    { text: 'Humanode', x: 0.51 },
    { text: 'Linea', pin: 2, x: 0.79 },
  ],
  [
    { text: 'Layerzero', x: 0.02 },
    { text: 'Worldcoin', x: 0.28 },
    { text: 'Aptos', x: 0.55 },
    { text: 'CyberConnect', pin: 0, x: 0.78 },
  ],
  [
    { text: 'Magic Eden', x: 0.02 },
    { text: 'Phoenix', x: 0.32 },
    { text: 'Drift', x: 0.56 },
    { text: 'Analog', x: 0.72 },
    { text: 'EtherFi', pin: 0, x: 0.87 },
  ],
];

const MAX_CONTENT_WIDTH = 820;
const CONSTRAINT_DIST = 1.2;
const ITERATIONS = 12;
const DAMPING = 0.97;
const GRAVITY = 0.15;
const BOUNCE = 0.4;
const FIXED_DT = 1 / 120;
const MAX_STEPS = 4;
const INITIAL_UNLOCKED = 4;
const UNLOCK_PULL_STEP = 24;
const GRAB_RADIUS = 42;
const FINAL_GLOW_DELAY = 700;
const FINAL_FORM_DURATION = 2800;

function getMetrics(stageWidth: number): Metrics {
  const fontSize = Math.max(9, Math.min(22, stageWidth * 0.0172));

  return {
    fontSize,
    font: `600 ${fontSize}px Montserrat, Arial, sans-serif`,
    lineHeight: fontSize * 1.45,
    rowGap: fontSize * 1.95,
    letterGap: Math.max(1.6, fontSize * 0.18),
    radius: Math.max(4.2, fontSize * 0.32),
    maxLinkRest: Math.max(26, fontSize * 2.2),
  };
}

function makeGraphemes(text: string) {
  const intlWithSegmenter = Intl as typeof Intl & {
    Segmenter?: new (locale?: string, options?: { granularity: 'grapheme' }) => {
      segment: (value: string) => Iterable<{ segment: string }>;
    };
  };

  if (intlWithSegmenter.Segmenter) {
    const segmenter = new intlWithSegmenter.Segmenter(undefined, { granularity: 'grapheme' });
    return [...segmenter.segment(text)].map((segment) => segment.segment);
  }
  return Array.from(text);
}

function buildTextModel(rows: Slot[][]) {
  const chars: string[] = [];
  const pins = new Set<number>();
  const aria = rows.map((row) => row.map((slot) => slot.text).join('   ')).join('\n');

  for (const row of rows) {
    for (const slot of row) {
      const slotChars = makeGraphemes(slot.text);
      slotChars.forEach((ch, idx) => {
        if (slot.pin === idx) pins.add(chars.length);
        chars.push(ch);
      });
    }
  }

  return { aria, chars, pins };
}

function layoutPositions(rows: Slot[][], widths: number[], stageWidth: number, viewportHeight: number, metrics: Metrics) {
  const positions: Pos[] = [];
  const contentWidth = Math.min(MAX_CONTENT_WIDTH, Math.max(220, stageWidth * 0.92), Math.max(220, stageWidth - 24));
  const offsetX = Math.max(20, (stageWidth - contentWidth) / 2);
  const rowGap = Math.min(metrics.rowGap, Math.max(metrics.fontSize * 1.45, (viewportHeight - metrics.lineHeight - 150) / (rows.length - 1)));
  const totalHeight = (rows.length - 1) * rowGap + metrics.lineHeight;
  const offsetY = Math.max(24, (viewportHeight - totalHeight) * 0.48);
  let readingIdx = 0;

  for (let rowIdx = 0; rowIdx < rows.length; rowIdx++) {
    const row = rows[rowIdx];
    const y = offsetY + rowIdx * rowGap;

    for (const slot of row) {
      const slotChars = makeGraphemes(slot.text);
      const slotStart = readingIdx;
      const slotWidth = slotChars.reduce((sum, _, idx) => {
        const gap = idx < slotChars.length - 1 ? metrics.letterGap : 0;
        return sum + widths[slotStart + idx] + gap;
      }, 0);
      let x = offsetX + slot.x * contentWidth;
      x = Math.min(x, offsetX + contentWidth - slotWidth);

      for (let charIdx = 0; charIdx < slotChars.length; charIdx++) {
        const w = widths[readingIdx];
        positions[readingIdx] = { x, y, w };
        x += w + metrics.letterGap;
        readingIdx++;
      }
    }
  }

  return positions;
}

function buildZigzagMapping(positions: Pos[], lineHeight: number) {
  const lines = new Map<number, number[]>();
  positions.forEach((pos, idx) => {
    const key = Math.round(pos.y / lineHeight);
    lines.set(key, [...(lines.get(key) ?? []), idx]);
  });

  const sorted = [...lines.entries()].sort(([a], [b]) => a - b).map(([, indices]) => indices);
  const lastLineIdx = sorted.length - 1;
  const needFlip = lastLineIdx % 2 === 1;
  const order: number[] = [];

  sorted.forEach((indices, li) => {
    const reversed = needFlip ? li % 2 === 0 : li % 2 === 1;
    order.push(...(reversed ? [...indices].reverse() : indices));
  });

  return order;
}

function isDragged(idx: number, drags: Map<number, Drag>) {
  for (const drag of drags.values()) if (drag.idx === idx) return true;
  return false;
}

function countUnlocked(letters: Letter[]) {
  return letters.reduce((total, l) => total + (!l.pinned && !l.locked ? 1 : 0), 0);
}

function unlockToCount(letters: Letter[], targetUnlocked: number) {
  let budget = Math.max(INITIAL_UNLOCKED, targetUnlocked);

  for (let i = letters.length - 1; i >= 0 && budget > 0; i--) {
    const l = letters[i];
    if (l.pinned) continue;
    if (l.locked) {
      l.locked = false;
      l.px = l.x;
      l.py = l.y;
    }
    budget--;
  }
}

function unlockByDrag(letters: Letter[], drag: Drag) {
  const l = letters[drag.idx];
  const pull = Math.hypot(l.x - drag.startX, l.y - drag.startY);
  unlockToCount(letters, drag.baseUnlocked + Math.floor(pull / UNLOCK_PULL_STEP));
}

function swayInitialDangling(letters: Letter[], now: number, metrics: Metrics) {
  const loose = letters.filter((l) => !l.locked && !l.pinned);
  const anchor = loose[0];
  if (!anchor) return;

  const t = now / 1000;

  loose.forEach((l, looseIdx) => {
    const phase = t * 1.7 + looseIdx * 0.72;
    l.x = anchor.ox + Math.sin(phase) * metrics.fontSize * 0.15;
    l.y = anchor.oy + metrics.fontSize * 0.36 + looseIdx * metrics.fontSize * 0.82 + Math.cos(phase * 0.9) * metrics.fontSize * 0.08;
    l.px = l.x;
    l.py = l.y;
  });
}

function arrangeLooseAtBottom(letters: Letter[], stageWidth: number, viewportHeight: number, metrics: Metrics) {
  const loose = letters.filter((l) => !l.locked && !l.pinned);
  if (!loose.length) return;

  const pad = Math.max(10, metrics.fontSize * 0.8);
  const step = Math.max(metrics.fontSize * 0.86, metrics.radius * 2.25);
  let x = pad;
  let y = viewportHeight - metrics.lineHeight - pad;

  for (const l of loose) {
    const advance = Math.max(l.w + metrics.letterGap * 2.4, step);
    if (x + advance > stageWidth - pad) {
      x = pad;
      y -= metrics.lineHeight * 0.9;
    }

    l.x = x;
    l.y = Math.max(metrics.lineHeight, y);
    l.px = l.x;
    l.py = l.y;
    x += advance;
  }
}

function easeInOutCubic(value: number) {
  const t = Math.max(0, Math.min(1, value));
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function animatePinnedFinalWord(
  letters: Letter[],
  stageWidth: number,
  viewportHeight: number,
  now: number,
  startedAt: number,
  measure: CanvasRenderingContext2D | null,
) {
  const pinned = letters.filter((l) => l.pinned).sort((a, b) => a.readingIdx - b.readingIdx);
  if (!pinned.length) return;

  const fontSize = Math.max(30, Math.min(52, stageWidth * 0.0405));
  const gap = fontSize * 0.1;
  if (measure) measure.font = `600 ${fontSize}px Montserrat, Arial, sans-serif`;

  const widths = pinned.map((l) => Math.max(measure?.measureText(l.ch.toUpperCase()).width ?? l.w * 2.2, fontSize * 0.56));
  const totalWidth = widths.reduce((sum, w) => sum + w, 0) + gap * (pinned.length - 1);
  let x = (stageWidth - totalWidth) / 2;
  const y = Math.max(150, Math.min(viewportHeight * 0.56, viewportHeight - fontSize * 2.4));
  const progress = easeInOutCubic((now - startedAt - FINAL_GLOW_DELAY) / FINAL_FORM_DURATION);

  pinned.forEach((l, idx) => {
    const targetX = x;
    const targetY = y;
    l.x = l.ox + (targetX - l.ox) * progress;
    l.y = l.oy + (targetY - l.oy) * progress;
    l.px = l.x;
    l.py = l.y;
    x += widths[idx] + gap;
  });
}

export default function App() {
  const stageRef = useRef<HTMLElement>(null);
  const metricsRef = useRef<Metrics>(getMetrics(1280));
  const measureRef = useRef<CanvasRenderingContext2D | null>(null);
  const lettersRef = useRef<Letter[]>([]);
  const linksRef = useRef<RopeLink[]>([]);
  const orderRef = useRef<number[]>([]);
  const dragsRef = useRef(new Map<number, Drag>());
  const revealedRef = useRef(false);
  const revealStartedAtRef = useRef(-1);
  const startedRef = useRef(false);
  const rafRef = useRef(0);
  const [letters, setLetters] = useState<Letter[]>([]);
  const [mode, setMode] = useState<Mode>('idle');
  const [revealed, setRevealed] = useState(false);
  const [hintDismissed, setHintDismissed] = useState(false);
  const textModel = useMemo(() => buildTextModel(TEXT_ROWS), []);
  const { aria, chars, pins: pinnedReading } = textModel;

  const getStageWidth = useCallback(() => {
    const stage = stageRef.current;
    return Math.max(240, stage?.getBoundingClientRect().width ?? 1280);
  }, []);

  const computePositions = useCallback(() => {
    let ctx = measureRef.current;
    if (!ctx) {
      ctx = document.createElement('canvas').getContext('2d');
      measureRef.current = ctx;
    }
    if (!ctx) return [];
    const metrics = getMetrics(getStageWidth());
    metricsRef.current = metrics;
    ctx.font = metrics.font;
    const widths = chars.map((g) => Math.max(ctx.measureText(g).width, g === ' ' ? 8 : 10));
    return layoutPositions(TEXT_ROWS, widths, getStageWidth(), window.innerHeight, metrics);
  }, [chars, getStageWidth]);

  const computeRestLengths = useCallback((lettersToMeasure: Letter[]) => {
    const links: RopeLink[] = [];
    let prev = -1;

    for (let i = 0; i < lettersToMeasure.length; i++) {
      if (lettersToMeasure[i].pinned) continue;
      if (prev < 0) {
        prev = i;
        continue;
      }

      const a = lettersToMeasure[prev];
      const b = lettersToMeasure[i];
      const metrics = metricsRef.current;
      const dist = Math.hypot(
        b.ox + b.w / 2 - (a.ox + a.w / 2),
        b.oy + metrics.lineHeight / 2 - (a.oy + metrics.lineHeight / 2),
      );
      links.push({ a: prev, b: i, rest: Math.min(dist * CONSTRAINT_DIST, metrics.maxLinkRest) });
      prev = i;
    }

    linksRef.current = links;
  }, []);

  const reset = useCallback(() => {
    const positions = computePositions();
    const order = buildZigzagMapping(positions, metricsRef.current.lineHeight);
    orderRef.current = order;

    const next = order.map((readingIdx) => {
      const p = positions[readingIdx];
      return {
        ch: chars[readingIdx],
        w: p.w,
        x: p.x,
        y: p.y,
        ox: p.x,
        oy: p.y,
        px: p.x,
        py: p.y,
        readingIdx,
        locked: true,
        pinned: pinnedReading.has(readingIdx),
        gone: false,
      };
    });

    let unlocked = 0;
    for (let i = next.length - 1; i >= 0 && unlocked < INITIAL_UNLOCKED; i--) {
      if (next[i] && !next[i].pinned) {
        next[i].locked = false;
        unlocked++;
      }
    }

    computeRestLengths(next);
    lettersRef.current = next;
    dragsRef.current.clear();
    revealedRef.current = false;
    revealStartedAtRef.current = -1;
    startedRef.current = false;
    setRevealed(false);
    setMode('idle');
    setLetters([...next]);
  }, [chars, pinnedReading, computePositions, computeRestLengths]);

  useEffect(() => {
    reset();

    const onResize = () => {
      const positions = computePositions();
      const current = lettersRef.current;
      if (!current.length) return;

      for (const l of current) {
        const np = positions[l.readingIdx];
        if (!np) continue;
        if (l.locked || l.pinned) {
          l.x = np.x;
          l.y = np.y;
          l.px = np.x;
          l.py = np.y;
        }
        l.ox = np.x;
        l.oy = np.y;
        l.w = np.w;
      }

      computeRestLengths(current);
      arrangeLooseAtBottom(current, getStageWidth(), window.innerHeight, metricsRef.current);
      setLetters([...current]);
    };

    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [reset, computePositions, computeRestLengths]);

  useEffect(() => {
    const simulate = (now: number) => {
      const letters = lettersRef.current;
      const drags = dragsRef.current;
      const links = linksRef.current;
      if (!letters.length) return;
      if (!startedRef.current && !drags.size) {
        swayInitialDangling(letters, now, metricsRef.current);
        return;
      }
      const fullyUnraveled = letters.every((l) => l.pinned || !l.locked);
      if (fullyUnraveled && !revealedRef.current) {
        revealedRef.current = true;
        revealStartedAtRef.current = now;
        setRevealed(true);
      }
      if (revealedRef.current) {
        animatePinnedFinalWord(letters, getStageWidth(), window.innerHeight, now, revealStartedAtRef.current, measureRef.current);
      }

      if (drags.size) {
        for (const drag of drags.values()) {
          unlockByDrag(letters, drag);
        }
      }

      // Verlet.
      for (let i = 0; i < letters.length; i++) {
        const l = letters[i];
        if (l.pinned) {
          if (!revealedRef.current) {
            l.x = l.ox;
            l.y = l.oy;
            l.px = l.x;
            l.py = l.y;
          }
          continue;
        }
        if (l.locked || isDragged(i, drags)) continue;
        const vx = (l.x - l.px) * DAMPING;
        const vy = (l.y - l.py) * DAMPING;
        l.px = l.x;
        l.py = l.y;
        l.x += vx;
        l.y += vy + GRAVITY;
      }

      // Distance constraints. After full unravel, detach all loose words from the pinned phrase.
      if (!fullyUnraveled) for (let iter = 0; iter < ITERATIONS; iter++) {
        const metrics = metricsRef.current;
        for (const link of links) {
          const a = letters[link.a];
          const b = letters[link.b];
          if (a.locked && b.locked) continue;

          const ax = a.x + a.w / 2;
          const ay = a.y + metrics.lineHeight / 2;
          const bx = b.x + b.w / 2;
          const by = b.y + metrics.lineHeight / 2;
          const dx = bx - ax;
          const dy = by - ay;
          const dist = Math.hypot(dx, dy) || 0.001;
          const diff = (dist - link.rest) / dist;
          const aFixed = a.locked || isDragged(link.a, drags);
          const bFixed = b.locked || isDragged(link.b, drags);

          if (aFixed && !bFixed) {
            b.x -= dx * diff;
            b.y -= dy * diff;
          } else if (!aFixed && bFixed) {
            a.x += dx * diff;
            a.y += dy * diff;
          } else if (!aFixed && !bFixed) {
            a.x += dx * diff * 0.5;
            a.y += dy * diff * 0.5;
            b.x -= dx * diff * 0.5;
            b.y -= dy * diff * 0.5;
          }
        }
      }

      // Reference circle collision.
      for (let i = 0; i < letters.length; i++) {
        if (letters[i].locked || letters[i].pinned) continue;
        const metrics = metricsRef.current;
        const a = letters[i];
        const acx = a.x + a.w / 2;
        const acy = a.y + metrics.lineHeight / 2;
        for (let j = i + 1; j < letters.length; j++) {
          if (letters[j].locked || letters[j].pinned) continue;
          if (Math.abs(i - j) === 1) continue;
          const b = letters[j];
          const bcx = b.x + b.w / 2;
          const bcy = b.y + metrics.lineHeight / 2;
          const dx = bcx - acx;
          const dy = bcy - acy;
          const dist = Math.hypot(dx, dy) || 0.001;
          const minDist = metrics.radius * 2;
          if (dist < minDist) {
            const overlap = ((minDist - dist) / dist) * 0.5;
            const aD = isDragged(i, drags);
            const bD = isDragged(j, drags);
            if (aD) {
              b.x += dx * overlap;
              b.y += dy * overlap;
            } else if (bD) {
              a.x -= dx * overlap;
              a.y -= dy * overlap;
            } else {
              a.x -= dx * overlap;
              a.y -= dy * overlap;
              b.x += dx * overlap;
              b.y += dy * overlap;
            }
          }
        }
      }

      // Boundary.
      const rect = stageRef.current?.getBoundingClientRect();
      if (!rect) return;
      const minX = -rect.left;
      const minY = -rect.top;
      const maxX = window.innerWidth - rect.left;
      const maxY = window.innerHeight - rect.top;

      for (let i = 0; i < letters.length; i++) {
        const l = letters[i];
        const metrics = metricsRef.current;
        if (l.locked || l.pinned || isDragged(i, drags)) continue;
        if (l.x < minX) {
          l.x = minX;
          l.px = l.x + (l.x - l.px) * BOUNCE;
        }
        if (l.x + l.w > maxX) {
          l.x = maxX - l.w;
          l.px = l.x + (l.x - l.px) * BOUNCE;
        }
        if (l.y < minY) {
          l.y = minY;
          l.py = l.y + (l.y - l.py) * BOUNCE;
        }
        if (l.y + metrics.lineHeight > maxY) {
          l.y = maxY - metrics.lineHeight;
          l.py = l.y + (l.y - l.py) * BOUNCE;
        }
      }
    };

    let accumulator = 0;
    let lastTime = -1;

    const render = (now: number) => {
      if (lastTime < 0) {
        lastTime = now;
        rafRef.current = requestAnimationFrame(render);
        return;
      }

      const dt = Math.min((now - lastTime) / 1000, MAX_STEPS * FIXED_DT);
      lastTime = now;
      accumulator += dt;

      while (accumulator >= FIXED_DT) {
        simulate(now);
        accumulator -= FIXED_DT;
      }

      setLetters([...lettersRef.current]);
      rafRef.current = requestAnimationFrame(render);
    };

    rafRef.current = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafRef.current);
  }, []);

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    setHintDismissed(true);

    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return;

    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const letters = lettersRef.current;
    const metrics = metricsRef.current;
    const candidates = letters
      .map((l, idx) => ({ l, idx, d: Math.hypot(x - (l.x + l.w / 2), y - (l.y + metrics.lineHeight / 2)) }))
      .filter(({ l, d }) => !l.locked && !l.pinned && d <= GRAB_RADIUS)
      .sort((a, b) => a.d - b.d);

    const target = candidates[0];
    if (!target || isDragged(target.idx, dragsRef.current)) return;

    dragsRef.current.set(event.pointerId, {
      idx: target.idx,
      offsetX: x - target.l.x,
      offsetY: y - target.l.y,
      startX: target.l.x,
      startY: target.l.y,
      baseUnlocked: countUnlocked(letters),
    });
    startedRef.current = true;
    target.l.locked = false;
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
    setMode('drag');
  };

  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const drag = dragsRef.current.get(event.pointerId);
    const rect = stageRef.current?.getBoundingClientRect();
    if (!drag || !rect) return;

    const l = lettersRef.current[drag.idx];
    l.x = event.clientX - rect.left - drag.offsetX;
    l.y = event.clientY - rect.top - drag.offsetY;
    l.px = l.x;
    l.py = l.y;
    l.locked = false;
    unlockByDrag(lettersRef.current, drag);
  };

  const clearDrag = (event: PointerEvent<HTMLElement>) => {
    dragsRef.current.delete(event.pointerId);
    if (!dragsRef.current.size) setMode('idle');
  };

  const danglingHint = letters.find((letter) => !letter.locked && !letter.pinned);

  return (
    <main className={`page mode-${mode} ${revealed ? 'mode-reveal' : ''}`}>
      <a className="byline" href="https://x.com/SherhanEth" target="_blank" rel="noreferrer">
        built by @SherhanEth
      </a>
      <h1 className="headline">THE REAL REWARD WAS</h1>
      <section
        ref={stageRef}
        className="stage"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={clearDrag}
        onPointerCancel={clearDrag}
      >
        <div className="letters" aria-label={aria}>
          {letters.map((letter, idx) => (
            <span
              key={`${letter.readingIdx}-${idx}`}
              className={`letter ${letter.pinned ? 'pinned' : ''} ${!letter.locked ? 'draggable' : ''} ${isDragged(idx, dragsRef.current) ? 'dragging' : ''}`}
              style={{ transform: `translate(${letter.x}px, ${letter.y}px)` }}
            >
              {letter.ch === ' ' ? '\u00A0' : letter.ch}
            </span>
          ))}
        </div>

        {danglingHint && !hintDismissed && (
          <div
            className="drag-tail"
            style={{
              opacity: mode === 'drag' ? 0 : 1,
              transform: `translate(${danglingHint.x + 38}px, ${danglingHint.y + 46}px)`,
            }}
            aria-hidden="true"
          >
            <i>↖</i>
            <span>DRAG ME</span>
          </div>
        )}
      </section>
    </main>
  );
}
