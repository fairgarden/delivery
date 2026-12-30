'use client'

import { startTransition, useActionState, useId, type FormEvent, type ReactNode } from 'react'
import { Button } from '@fairgarden/design/actions/button'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@fairgarden/design/disclosure/collapsible'
import { Form, FormActions } from '@fairgarden/design/forms/form'
import { Radio } from '@fairgarden/design/forms/radio'
import { RadioGroup } from '@fairgarden/design/forms/radio-group'
import type from '@fairgarden/design/utils/type.module.css'
import { Locale } from '@fairgarden/delivery/app/[tenant]/[locale]/[prefs]/[flags]/_locales'
import { groupKey, type Choices } from '@fairgarden/delivery/lib/often'
import type { Heard } from '@fairgarden/delivery/lib/preferences'
import type { Choice, Often } from '@fairgarden/delivery/lib/schema'
import { orUnsent } from '@fairgarden/delivery/lib/ui/or-unsent'
import { Note } from '@fairgarden/delivery/lib/ui/Page'
import { useScripted } from '@fairgarden/delivery/lib/ui/scripted'
import { NotThrough, type Again } from '@fairgarden/delivery/lib/ui/Unsent'
import { STAYS, type Unsent } from '@fairgarden/delivery/lib/unsent'
import styles from './choices.module.css'
import { LocalePreferences } from './_locales'

/** One question, with every answer there is. */
function Question({ name, title, small = false, value, answers }: { name: string; title: ReactNode; /** One of many alike. */ small?: boolean; value: string; answers: readonly { value: string; words: ReactNode; note?: ReactNode }[] }) {
  const id = useId()
  return (
    <div className={styles.question}>
      {small ? (
        <h3 id={id} className={type.typeFieldLabel}>
          {title}
        </h3>
      ) : (
        <h2 id={id} className={type.typeSubhead}>
          {title}
        </h2>
      )}
      <RadioGroup className={small ? styles.beside : undefined} name={name} aria-labelledby={id} defaultValue={value}>
        {answers.map((answer) => (
          <Radio key={answer.value} value={answer.value} description={answer.note}>
            {answer.words}
          </Radio>
        ))}
      </RadioGroup>
    </div>
  )
}

export const OFTEN_ANSWERS: readonly { value: Often; words: ReactNode; note: ReactNode }[] = [
  { value: 'AsItComes', words: <LocalePreferences.AsItComes />, note: <LocalePreferences.AsItComesNote /> },
  { value: 'Weekly', words: <LocalePreferences.Weekly />, note: <LocalePreferences.WeeklyNote /> },
  { value: 'Monthly', words: <LocalePreferences.Monthly />, note: <LocalePreferences.MonthlyNote /> },
  { value: 'Never', words: <LocalePreferences.Never />, note: <LocalePreferences.NeverNote /> },
]

/** The same question of each group, or of each topic: folded away until somebody has said something of one, as most never do. */
function OfEach({ title, note, names, kept, named, answer, titleOf }: { title: ReactNode; note: ReactNode; names: readonly string[]; kept: readonly Choice[]; /** What the form calls each name, and the answer for it, before its place. */ named: string; answer: string; titleOf: (name: string) => ReactNode }) {
  if (names.length === 0) return null
  return (
    <Collapsible defaultOpen={kept.length > 0}>
      <CollapsibleTrigger>{title}</CollapsibleTrigger>
      <CollapsiblePanel>
        <div className={styles.groups}>
          <p>{note}</p>
          {names.map((name, place) => (
            <div key={name}>
              <input type="hidden" name={`${named}-${place}`} value={name} />
              <Question
                small
                name={`${answer}-${place}`}
                title={titleOf(name)}
                value={kept.find((choice) => groupKey(choice.name) === groupKey(name))?.often ?? ''}
                answers={[
                  { value: '', words: <LocalePreferences.LikeTheRest /> },
                  ...OFTEN_ANSWERS.map(({ value, words }) => ({ value, words: value === 'Never' ? <LocalePreferences.NotAtAll /> : words })),
                ]}
              />
            </div>
          ))}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  )
}

/** The same questions whoever answers them: on their own page, or read out by somebody who fills it in for them. With when they were last kept for its `key`, as what is kept can be other than what was picked: on paper everything comes once a month. */
export function ChoicesForm({
  kept,
  heard,
  named,
  paper,
  save,
  again,
}: {
  kept: Choices
  /** Those who have written to them, as each signs it, empty for the organization itself; and what about. */
  heard: Heard
  /** What the organization is called. */
  named: string
  /** Whether it can be on paper. */
  paper: boolean
  save: (before: Unsent | null, form: FormData) => Promise<Unsent>
  again: Again
}) {
  const scripted = useScripted()
  const [why, dispatch, saving] = useActionState<Unsent | null, FormData>(scripted ? orUnsent<Unsent | null>(save, (why) => why) : save, null)
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (saving) return
    const form = new FormData(event.currentTarget)
    form.set(STAYS, '')
    startTransition(() => dispatch(form))
  }
  return (
    <Form action={dispatch} onSubmit={onSubmit} busy={saving}>
      <Question name="often" title={<LocalePreferences.HowOften />} value={kept.often} answers={OFTEN_ANSWERS} />
      {paper ? (
        <Question
          name="method"
          title={<LocalePreferences.How />}
          value={kept.method}
          answers={[
            { value: 'Email', words: <LocalePreferences.ByEmail />, note: <LocalePreferences.ByEmailNote /> },
            { value: 'Mail', words: <LocalePreferences.OnPaper />, note: <LocalePreferences.OnPaperNote /> },
          ]}
        />
      ) : null}
      <OfEach
        title={<LocalePreferences.ByGroup />}
        note={<LocalePreferences.ByGroupNote />}
        names={heard.writers}
        kept={kept.groups}
        named="writer"
        answer="group"
        titleOf={(name) => (name ? <bdi>{name}</bdi> : <LocalePreferences.FromItself name={named} />)}
      />
      <OfEach
        title={<LocalePreferences.ByTopic />}
        note={
          <>
            <LocalePreferences.ByTopicNote /> <LocalePreferences.MoreThanOne />
          </>
        }
        names={heard.topics}
        kept={kept.tags}
        named="about"
        answer="topic"
        titleOf={(name) => <bdi>{name}</bdi>}
      />
      <Note>
        <LocalePreferences.Always /> <LocalePreferences.LeftOut />
      </Note>
      {why ? <NotThrough why={why} again={again} /> : null}
      <FormActions>
        <Button type="submit" variant="solid" size="lg">
          {saving ? <Locale.Saving /> : <LocalePreferences.Save />}
        </Button>
      </FormActions>
    </Form>
  )
}
