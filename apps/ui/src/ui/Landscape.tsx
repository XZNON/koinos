import { memo, useId, useSyncExternalStore } from 'react';
import { Image as ImageIcon } from 'lucide-react';
import { helpStorage } from '../help/storage.js';
import { IconButton } from './IconButton.js';

const scenes = ['Alpenglow', 'Lagoon', 'Moonrise'] as const;
const storageKey = 'koinos.landscape.v1';

const subscribers = new Set<() => void>();
const subscribe = (fn: () => void) => {
  subscribers.add(fn);
  return () => subscribers.delete(fn);
};
const readScene = () => scenes.find((s) => s === helpStorage.get(storageKey)) ?? scenes[0];

export function Scenery() {
  const scene = useSyncExternalStore(subscribe, readScene, readScene);
  return (
    <div aria-hidden className="scenery" data-scene={scene}>
      <Vista />
    </div>
  );
}

// Stable outlines keep every ridge and reflection in place as the light changes.
// Paths are built once, outside React's render loop.
function terrain() {
  let seed = 83;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const pt = (x: number, y: number) => Math.round(x) + ',' + Math.round(y);

  function ridge(heights: number[], trees = 0) {
    const step = 1600 / (heights.length - 1);
    let path = 'M0,1000';
    let forest = '';
    let noise = 0;
    for (let x = 0; x < 1600; x += 2) {
      const i = Math.floor(x / step);
      const a = heights[i] ?? 0;
      noise = noise * 0.91 + (random() - 0.5) * 6;
      const y = a + ((heights[i + 1] ?? a) - a) * (x / step - i) + noise;
      path += 'L' + pt(x, y);
      if (trees && random() < 0.34) {
        const h = (0.12 + random() ** 3) * trees;
        forest += 'M' + pt(x, y - h);
        for (const side of [1, -1]) {
          for (let k = 1; k <= 6; k++) {
            const row = side > 0 ? k : 7 - k;
            const w = h * (0.025 + 0.019 * row);
            const top = y - h + (row * h) / 6;
            forest += 'L' + pt(x + side * w, top) + 'L' + pt(x + side * w * 0.45, top - h * 0.036);
            if (row === 6 && side > 0) forest += 'L' + pt(x, y + 6);
          }
        }
        forest += 'Z';
      }
    }
    return path + 'L1600,1000Z' + forest;
  }
  const ridges = [
    ridge([
      420, 380, 458, 421, 480, 450, 410, 477, 425, 496, 468, 512, 481, 430, 468, 403, 434, 491, 398,
      364, 420,
    ]),
    ridge([310, 383, 419, 395, 465, 511, 482, 527, 548, 580, 546, 489, 518, 470, 411, 383, 326]),
    ridge([418, 408, 466, 492, 548, 574, 609, 620, 590, 573, 510, 532, 495, 440, 436], 18),
    ridge(
      [455, 513, 558, 610, 645, 678, 710, 762, 778, 750, 711, 676, 640, 603, 559, 524, 453],
      47,
    ),
    ridge(
      [464, 553, 626, 682, 743, 838, 928, 954, 1000, 1010, 940, 899, 841, 788, 724, 608, 590],
      119,
    ),
  ];
  let ripples = '',
    shimmer = '',
    stars = '';
  for (let i = 0; i < 670; i++) {
    const y = random() ** 2 * 345;
    ripples += 'M' + pt(random() * 1600, 655 + y) + 'h' + Math.round(1 + random() * 60) + 'v1h-24Z';
    if (i < 260)
      shimmer +=
        'M' +
        pt(880 + (random() - 0.5) * (100 + y) * random(), 655 + y) +
        'h' +
        Math.round(random() * 42) +
        'v2Z';
    if (i < 210) stars += 'M' + pt(random() * 1600, random() * 407) + 'h' + (0.1 + random() * 0.4);
  }
  return { ridges, ripples, shimmer, stars };
}
const view = terrain();

const Vista = memo(function Vista() {
  const id = useId();
  const paint = (name: string) => 'url(#' + id + name + ')';
  const washes = {
    sky: ['--zenith', '--sky', '--dawn', '--horizon'],
    water: ['--horizon', '--dawn', '--sky', '--zenith'],
    mist: ['--ridge', '--haze'],
  };
  return (
    <svg className="vista" aria-hidden viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice">
      <defs>
        {Object.entries(washes).map(([name, colors]) => (
          <linearGradient id={id + name} key={name} x2="0" y2="1">
            {colors.map((color, i) => (
              <stop key={color} offset={i / (colors.length - 1)} stopColor={'var(' + color + ')'} />
            ))}
          </linearGradient>
        ))}
        <radialGradient id={id + 'glow'}>
          <stop stopColor="var(--sun)" stopOpacity=".9" />
          <stop offset=".34" stopColor="var(--horizon)" stopOpacity=".56" />
          <stop offset="1" stopColor="var(--dawn)" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="1600" height="660" fill={paint('sky')} />
      <path
        d={view.stars}
        stroke="var(--sun)"
        strokeWidth="2"
        strokeLinecap="round"
        opacity=".72"
      />
      <ellipse cx="895" cy="430" rx="655" ry="373" fill={paint('glow')} />
      <circle className="vista-sun" cx="895" cy="413" r="75" fill="var(--sun)" />
      <g fill="var(--sun)" opacity=".42">
        <path d="M0 293l375 16 93 13 192 8-261 4L0 322zM450 355l169 6 47 6 206 6-291 1zM790 454l180-7 123-11 172-1-173 17zM999 321l196-14 93-20 133-4 179-38v45l-351 26z" />
      </g>
      <path d={view.ridges[0]} fill="var(--haze)" opacity=".75" />
      <path d={view.ridges[1]} fill={paint('mist')} />
      <path d={view.ridges[2]} fill="var(--ridge)" />
      <rect y="655" width="1600" height="345" fill={paint('water')} />
      <path d={view.ripples} fill="var(--sun)" opacity=".35" />
      <path d={view.shimmer} fill="var(--sun)" opacity=".74" />
      <path d={view.ridges[3]} fill="var(--woods)" />
      <path d={view.ridges[4]} fill="var(--pine)" />
      <g fill="var(--pine)" className="vista-birds">
        {[
          [639, 375, 1],
          [711, 327, 0.78],
          [746, 350, 0.44],
          [673, 391, 0.52],
          [1010, 410, 0.5],
        ].map(([x, y, s]) => (
          <path
            key={x}
            transform={'translate(' + x + ' ' + y + ') scale(' + s + ')'}
            d="M-24 -7 Q-10 -8 0 0 Q8 -13 27 -13 Q11 -10 1 6 Q-12 -6 -24 -7"
          />
        ))}
      </g>
    </svg>
  );
});

/** The chooser stores only a decorative palette, never any workspace or actor data. */
export function Landscape({ full = false }: { full?: boolean }) {
  const scene = useSyncExternalStore(subscribe, readScene, readScene);
  const next = scenes[(scenes.indexOf(scene) + 1) % scenes.length] ?? scenes[0];
  const label = 'Change scenery to ' + next;
  return (
    <div className={full ? 'landscape panorama' : 'landscape banner'} data-scene={scene}>
      <Vista />
      <IconButton
        label={label}
        title={label}
        className="scene-switch"
        onClick={() => {
          helpStorage.set(storageKey, next);
          for (const notify of subscribers) notify();
        }}
      >
        <ImageIcon aria-hidden size={16} strokeWidth={1.5} absoluteStrokeWidth />
      </IconButton>
    </div>
  );
}
