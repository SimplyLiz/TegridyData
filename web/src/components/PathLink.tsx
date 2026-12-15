import type { ReactNode } from 'react'

interface Props {
  href: string
  className: string
  onOpen: () => void
  children: ReactNode
}

/** Echter Link, der ohne Neuladen wechselt. Öffnen im neuen Tab bleibt Sache des Browsers. */
export function PathLink({ href, className, onOpen, children }: Props) {
  return (
    <a
      href={href}
      className={className}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
        event.preventDefault()
        onOpen()
      }}
    >
      {children}
    </a>
  )
}
