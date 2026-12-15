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
  warn: 'M10 3L2.5 16.5h15zM10 8v4M10 14.3v.01',
  empty: 'M4 4h12v12H4zM7 10h6',
  partial: 'M4 4h12v12H4zM10 4v12M12.5 7h1M12.5 10h1M12.5 13h1',
} as const

export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg className={`icon icon-${name}`} viewBox="0 0 20 20" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  )
}
