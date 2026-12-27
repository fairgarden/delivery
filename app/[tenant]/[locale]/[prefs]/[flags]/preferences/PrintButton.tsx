'use client'

import type { ReactNode } from 'react'
import { Button } from '@fairgarden/design/actions/button'
import styles from './sheet.module.css'

/** The browser's own way to print is there without this, which is only shown where it does something. */
export const PrintButton = ({ children }: { children: ReactNode }) => (
  <Button className={styles.print} variant="solid" onClick={() => window.print()}>
    {children}
  </Button>
)
