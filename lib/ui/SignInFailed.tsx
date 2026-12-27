import type { ReactNode } from 'react'
import { Alert } from '@fairgarden/design/feedback/alert'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'

/** What `?error=` says, by its code. */
const ERRORS: Record<string, ReactNode> = {
  access_denied: <Locale.ErrorAccessDenied />,
  expired: <Locale.ErrorExpired />,
  sign_in_failed: <Locale.ErrorSignInFailed />,
}

/** That signing in did not work, on the page it came back to. */
export const SignInFailed = ({ error }: { error: string | undefined }) =>
  error ? (
    <Alert status="warning" statusLabel={<Locale.StatusWarning />} title={<Locale.ErrorTitle />}>
      {(Object.hasOwn(ERRORS, error) && ERRORS[error]) || <Locale.ErrorUnknown />}
    </Alert>
  ) : null
