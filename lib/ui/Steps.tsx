import type { ReactNode } from 'react'
import type from '@fairgarden/design/utils/type.module.css'
import styles from './steps.module.css'

/** What somebody does with their own hands, one thing after another. */
export function Steps({ children }: { children: ReactNode }) {
  return <ol className={styles.steps}>{children}</ol>
}

export function Step({ title, note, children }: { title: ReactNode; note?: ReactNode; children?: ReactNode }) {
  return (
    <li className={styles.step}>
      <h3 className={type.typeItemTitle ?? type.typeSubhead}>{title}</h3>
      {note ? <p>{note}</p> : null}
      {children}
    </li>
  )
}

/** An address as it goes on an envelope. */
export function Address({ label, name, lines }: { label: ReactNode; name?: string | null; lines: readonly string[] }) {
  return (
    <div className={styles.address}>
      <p className={type.typeFieldLabel}>{label}</p>
      <address>
        {[...(name ? [name] : []), ...lines].map((line, index) => (
          <bdi key={index}>{line}</bdi>
        ))}
      </address>
    </div>
  )
}

export function Addresses({ children }: { children: ReactNode }) {
  return <div className={styles.addresses}>{children}</div>
}
