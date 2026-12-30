import type { ReactNode } from 'react'
import { Button } from '@fairgarden/design/actions/button'
import { href, type Place } from '@fairgarden/delivery/lib/href'

/** A page of its own to print, by the browser alone: opening it is written down, so nothing fetches it ahead. */
export const Opens = ({ place, to, solid = false, children }: { place: Place; to: string; solid?: boolean; children: ReactNode }) => (
  <Button variant={solid ? 'solid' : undefined} render={<a href={href(to, place)} target="_blank" rel="noreferrer" />} nativeButton={false}>
    {children}
  </Button>
)
