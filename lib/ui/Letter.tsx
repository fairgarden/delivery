import { framed } from '@fairgarden/delivery/lib/shown'
import styles from './letter.module.css'

/**
 * What somebody else wrote, as they designed it: in a frame of its own, where
 * nothing in it runs, goes anywhere, or fetches what `policy` does not let it.
 */
export function Letter({ title, html, policy }: { title: string; html: string; policy: string }) {
  return <iframe className={styles.letter} title={title} sandbox="" referrerPolicy="no-referrer" loading="lazy" srcDoc={framed(html, policy)} />
}

/** The same with no design to it. */
export function PlainLetter({ children }: { children: string }) {
  return <pre className={styles.plain}>{children}</pre>
}
