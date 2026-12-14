import { Bot, ChartNoAxesColumn, BookMarked, Orbit, UsersRound } from 'lucide-react';
import { memo, useId } from 'react';
import type { AppMode } from '../types/github';

const art = {
  radiography: { icon: BookMarked, color: '#ab91ff', edge: '#7154ff' },
  profile: { icon: UsersRound, color: '#8de8ff', edge: '#397eff' },
  comparator: { icon: ChartNoAxesColumn, color: '#cba0ff', edge: '#995bff' },
  bot: { icon: Bot, color: '#77f7dd', edge: '#06a2b9' },
  atlas: { icon: Orbit, color: '#6ee7b7', edge: '#0ea5e9' },
};

// A single piece of decorative vector artwork. The tracks represent Git branches.
const routes = [
  'M0 81H100Q116 81 130 95L174 139Q185 150 201 150H274Q292 150 314 128L355 87',
  'M95 3L130 38Q141 49 160 49H217Q234 49 245 60L274 89Q287 102 306 102H550',
  'M75 199L162 112Q172 102 190 102H328',
  'M305 89L344 50Q355 39 378 39H426Q444 39 460 23L501 -18',
  'M324 90L380 146Q392 158 411 158H458Q476 158 489 145L546 88',
  'M360 102H389Q409 102 424 87L440 71Q452 59 469 59H560',
  'M308 103L343 138Q356 151 356 169V205',
];

const ports = [
  [152, 117],
  [196, 49],
  [229, 150],
  [265, 80],
  [407, 39],
  [437, 102],
  [481, 59],
  [471, 156],
  [399, 156],
  [356, 171],
  [213, 102],
  [116, 158],
];

export const PulseArt = memo(function PulseArt({ mode }: { mode: AppMode }) {
  const { icon: Icon, color, edge } = art[mode];
  const id = useId();
  const paint = (name: string) => 'url(#' + id + name + ')';
  const tile = 'M-12 -50Q0 -57 12 -50L82 -9Q98 0 82 9L12 50Q0 57 -12 50L-82 9Q-98 0 -82 -9Z';

  return (
    <svg aria-hidden="true" focusable="false" className="rp-art" viewBox="0 0 560 210" fill="none">
      <defs>
        <pattern id={id + 'grid'} width="24" height="24" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r="1" fill={color} opacity=".35" />
        </pattern>
        <radialGradient id={id + 'light'}>
          <stop stopColor={edge} stopOpacity=".68" />
          <stop offset="1" stopColor={edge} stopOpacity="0" />
        </radialGradient>
        <linearGradient id={id + 'glass'} x2=".8" y2="1">
          <stop stopColor={color} />
          <stop offset=".45" stopColor={edge} />
          <stop offset="1" stopColor="#221943" />
        </linearGradient>
        <linearGradient id={id + 'edge'}>
          <stop stopColor="#30285e" />
          <stop offset=".47" stopColor={edge} />
          <stop offset=".5" stopColor={color} />
          <stop offset=".54" stopColor={edge} />
          <stop offset="1" stopColor="#191634" />
        </linearGradient>
        <filter id={id + 'glow'} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="3" />
        </filter>
        <g id={id + 'network'}>
          {routes.map((d) => (
            <path key={d} d={d} />
          ))}
        </g>
      </defs>
      <rect width="560" height="210" fill={paint('grid')} />
      <ellipse cx="314" cy="102" rx="246" ry="115" fill={paint('light')} opacity=".35" />
      <g stroke={color} opacity=".22" strokeDasharray="3 5">
        <path d="M75 9L245 179H560M233 -15L312 64H455L536 145M87 128H280M386 119H560M0 66H197L236 105" />
      </g>
      <use
        href={'#' + id + 'network'}
        stroke={edge}
        strokeWidth="4"
        filter={paint('glow')}
        opacity=".6"
      />
      <use href={'#' + id + 'network'} stroke={color} strokeWidth="1.25" opacity=".7" />
      <use
        className="rp-signal"
        href={'#' + id + 'network'}
        stroke="#f6f5ff"
        strokeWidth="1.5"
        strokeDasharray="18 420"
      />
      {ports.map(([x, y], i) => (
        <g key={x} transform={`translate(${x} ${y})`}>
          <circle r="10" fill={paint('light')} />
          <circle r={i % 3 === 0 ? 5 : 3.5} fill="#17112d" stroke={color} strokeWidth="1.6" />
          {i % 3 !== 0 && <circle r="1.6" fill="white" />}
        </g>
      ))}
      <g transform="translate(314 78)">
        <ellipse cy="61" rx="140" ry="61" fill={paint('light')} />
        {[44, 22, 0].map((y, i) => (
          <g key={y} transform={`translate(0 ${y})`}>
            <path
              d="M-90 0H90V10Q90 15 82 19L12 60Q0 67 -12 60L-82 19Q-90 15 -90 10Z"
              fill={paint('edge')}
              stroke={color}
              strokeOpacity=".64"
            />
            <path d={tile} fill="#17142c" />
            <path
              d={tile}
              fill={paint('glass')}
              fillOpacity={i === 2 ? 0.94 : 0.38}
              stroke={i === 2 ? '#f5ecff' : color}
              strokeWidth="1.4"
            />
            <path d={tile} transform="scale(.92)" stroke="white" opacity=".23" />
            {i < 2 && <path d={tile} stroke={color} strokeWidth="5" filter={paint('glow')} />}
          </g>
        ))}
        <g transform="matrix(1 .58 -1 .58 0 0)">
          <Icon x={-23} y={-23} width="46" height="46" stroke="white" strokeWidth={1.85} />
        </g>
      </g>
    </svg>
  );
});
