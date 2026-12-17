const paths = {
  close: 'M5 5l10 10M15 5L5 15',
  more: 'M4.5 10h.01M10 10h.01M15.5 10h.01',
  up: 'M10 15V5M5.5 9.5L10 5l4.5 4.5',
  left: 'M12.5 4.5L7 10l5.5 5.5',
  right: 'M7.5 4.5L13 10l-5.5 5.5',
  down: 'M4.5 7.5L10 13l5.5-5.5',
  plus: 'M10 4v12M4 10h12',
  minus: 'M4 10h12',
  check: 'M4 10.5l4 4 8-9',
  copy: 'M7 7h9v9H7zM13 7V4H4v9h3',
  conflict: 'M3 6h8M8 3l3 3-3 3M17 14H9M12 11l-3 3 3 3',
  clock: 'M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM10 6v4.5l3 1.5',
  panelLeft: 'M3 4h14v12H3zM8 4v12',
  panelRight: 'M3 4h14v12H3zM12 4v12',
  stack: 'M10 3l7 3.5-7 3.5-7-3.5zM3.5 10.5L10 13.75l6.5-3.25M3.5 14L10 17.25 16.5 14',
  thread: 'M2.5 5.5h7v9h8',
  warn: 'M10 3L2.5 16.5h15zM10 8v4M10 14.3v.01',
  empty: 'M4 4h12v12H4zM7 10h6',
  partial: 'M4 4h12v12H4zM10 4v12M12.5 7h1M12.5 10h1M12.5 13h1',
  user: 'M10 10a3.25 3.25 0 1 0 0-6.5 3.25 3.25 0 0 0 0 6.5zM4 16.5c.8-2.9 3.1-4.5 6-4.5s5.2 1.6 6 4.5',
  lock: 'M5 9h10v8H5zM7 9V6.5a3 3 0 0 1 6 0V9',
  eye: 'M2 10s3-5.5 8-5.5 8 5.5 8 5.5-3 5.5-8 5.5S2 10 2 10zM10 12.25a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5z',
  eyeOff:
    'M3 3l14 14M8.4 4.7A7.6 7.6 0 0 1 10 4.5c5 0 8 5.5 8 5.5a14 14 0 0 1-2.2 2.9M5.6 6.3C3.3 7.8 2 10 2 10s3 5.5 8 5.5a7.4 7.4 0 0 0 3.4-.8M8.4 8.4a2.25 2.25 0 0 0 3.2 3.2',
  arrowRight: 'M4 10h12M11 5l5 5-5 5',
  quoteCheck: 'M3.5 4h13v9.5H9l-4 3v-3H3.5zM7 8.75l2 2 4-4',
  document: 'M5 2.5h6.5L15 6v11.5H5zM11.5 2.5V6H15M7.5 10h5M7.5 13h5',
} as const

export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg className={`icon icon-${name}`} viewBox="0 0 20 20" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  )
}
