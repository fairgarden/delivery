'use client'

import type { ReactNode } from 'react'
import { Alert } from '@fairgarden/design/feedback/alert'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import type { Unsent } from '@fairgarden/delivery/lib/unsent'

/** Where a form's page is: to load it again, and to sign in again and come back to it. */
export interface Again {
  page: string
  signIn: string
}

/** Why nothing came of a form, by its button, with what there is to do about it. */
export function NotThrough({ why, again }: { why: Unsent; again: Again }) {
  const words: Record<Unsent, ReactNode> = {
    'signed-out': (
      <>
        <Locale.SignedOut />{' '}
        {/* Beside this page, not in its place: what they filled in is on it. */}
        <a href={again.signIn} target="_blank">
          <Locale.SignInNewTab />
        </a>
      </>
    ),
    'someone-else': (
      <>
        <Locale.SomeoneElse />{' '}
        <a href={again.page}>
          <Locale.LoadAgain />
        </a>
      </>
    ),
    outdated: <Locale.Outdated />,
    'not-sent': <Locale.NotSent />,
    failed: <Locale.Failed />,
  }
  return (
    <Alert status="danger" statusLabel={<Locale.StatusError />} title={<Locale.NotTaken />}>
      {words[why]}
    </Alert>
  )
}
