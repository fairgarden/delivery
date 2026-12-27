'use client'

import { useEffect, useRef } from 'react'
import { Input } from '@fairgarden/design/forms/input'

/** A day in a form, which is most often today: as it is where they are, which only their browser knows. */
export function Today() {
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const now = new Date()
    const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-')
    if (input.current && !input.current.value) input.current.value = today
  }, [])
  return <Input ref={input} type="date" required chars={12} autoComplete="off" />
}
