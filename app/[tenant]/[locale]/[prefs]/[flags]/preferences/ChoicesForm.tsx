'use client'

import { useId, type ReactNode } from 'react'
import { Button } from '@fairgarden/design/actions/button'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@fairgarden/design/disclosure/collapsible'
import { Radio } from '@fairgarden/design/forms/radio'
import { RadioGroup } from '@fairgarden/design/forms/radio-group'
import type from '@fairgarden/design/utils/type.module.css'
import { groupKey, type Choices } from '@fairgarden/delivery/lib/often'
import type { Often } from '@fairgarden/delivery/lib/schema'
import { Note, Stack } from '@fairgarden/delivery/lib/ui/Page'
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

/** The same questions whoever answers them: on their own page, or read out by somebody who fills it in for them. With when they were last kept for its `key`, as what is kept can be other than what was picked: on paper everything comes once a month. */
export function ChoicesForm({
  kept,
  writers,
  named,
  paper,
  save,
}: {
  kept: Choices
  /** Those who have written to them, as each signs it: empty for the organization itself. */
  writers: readonly string[]
  /** What the organization is called. */
  named: string
  /** Whether it can be on paper. */
  paper: boolean
  save: (form: FormData) => Promise<void>
}) {
  const chosen = (name: string) => kept.groups.find((group) => groupKey(group.name) === groupKey(name))?.often ?? ''
  return (
    <form action={save}>
      <Stack>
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
        {writers.length > 0 ? (
          <Collapsible defaultOpen={kept.groups.length > 0}>
            <CollapsibleTrigger>
              <LocalePreferences.ByGroup />
            </CollapsibleTrigger>
            <CollapsiblePanel>
              <div className={styles.groups}>
                <p>
                  <LocalePreferences.ByGroupNote />
                </p>
                {writers.map((name, place) => (
                  <div key={name}>
                    <input type="hidden" name={`writer-${place}`} value={name} />
                    <Question
                      small
                      name={`group-${place}`}
                      title={name ? <bdi>{name}</bdi> : <LocalePreferences.FromItself name={named} />}
                      value={chosen(name)}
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
        ) : null}
        <Stack tight>
          <Note>
            <LocalePreferences.Always /> <LocalePreferences.LeftOut />
          </Note>
          <Stack row>
            <Button type="submit" variant="solid" size="lg">
              <LocalePreferences.Save />
            </Button>
          </Stack>
        </Stack>
      </Stack>
    </form>
  )
}
