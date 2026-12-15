import { type ReactNode, useRef } from 'react'
import { acceptedFiles } from '../lib/fileKinds.ts'

interface Props {
  multiple?: boolean
  onFiles: (files: File[]) => void
  children: ReactNode
  className?: string
  testId?: string
}

export function FilePicker({ multiple = false, onFiles, children, className, testId }: Props) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <button
        type="button"
        className={className ?? 'button small'}
        onClick={() => input.current?.click()}
      >
        {children}
      </button>
      <input
        ref={input}
        type="file"
        hidden
        multiple={multiple}
        accept={acceptedFiles}
        data-testid={testId}
        onChange={(event) => {
          const files = [...(event.target.files ?? [])]
          // Sonst löst dieselbe Datei beim zweiten Mal kein Ereignis aus.
          event.target.value = ''
          if (files.length > 0) onFiles(files)
        }}
      />
    </>
  )
}
