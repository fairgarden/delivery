'use client'

import { useRef, useState, type ReactNode } from 'react'
import { useFormStatus } from 'react-dom'
import { Button } from '@fairgarden/design/actions/button'
import { AlertDialog, AlertDialogActions, AlertDialogBody, AlertDialogCancel, AlertDialogDescription, AlertDialogPopup, AlertDialogTitle } from '@fairgarden/design/overlays/alert-dialog'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'

/**
 * The button of a form that does what cannot be taken back, and asks first. Until
 * its JavaScript has loaded it is the button itself, and does what it says at once:
 * what that does is said beside it too.
 */
export function AskFirst({
  title,
  about,
  yes,
  doing,
  no,
  destructive = false,
  children,
}: {
  /** The question: "Send it now?" */
  title: ReactNode
  /** What it does, in a sentence. */
  about: ReactNode
  /** The button that does it, and what that says until it is done. */
  yes: ReactNode
  doing: ReactNode
  /** The button that does not: what is kept. */
  no: ReactNode
  destructive?: boolean
  children: ReactNode
}) {
  const { pending } = useFormStatus()
  const [open, setOpen] = useState(false)
  const [wasPending, setWasPending] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  // It stays until the act is done, and this button may be on the page that is there then.
  if (pending !== wasPending) {
    setWasPending(pending)
    if (!pending) setOpen(false)
  }
  return (
    <>
      <Button
        ref={button}
        type="submit"
        destructive={destructive}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={(event) => {
          event.preventDefault()
          setOpen(true)
        }}
      >
        {children}
      </Button>
      <AlertDialog open={open} onOpenChange={(next) => setOpen(next || pending)} source={button}>
        <AlertDialogPopup status={destructive ? 'danger' : 'warning'} statusLabel={<Locale.StatusWarning />}>
          <AlertDialogBody>
            <AlertDialogTitle>{title}</AlertDialogTitle>
            <AlertDialogDescription>{about}</AlertDialogDescription>
          </AlertDialogBody>
          <AlertDialogActions>
            {/* As if the button under it had been pressed: the form it is in is what does it. */}
            <Button variant="solid" destructive={destructive} aria-busy={pending} onClick={() => button.current?.form?.requestSubmit()}>
              {pending ? doing : yes}
            </Button>
            <AlertDialogCancel disabled={pending}>{no}</AlertDialogCancel>
          </AlertDialogActions>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  )
}
