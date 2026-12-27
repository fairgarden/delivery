import type { ReactNode } from 'react'
import type from '@fairgarden/design/utils/type.module.css'
import { groupKey, type Choices } from '@fairgarden/delivery/lib/often'
import type { Often } from '@fairgarden/delivery/lib/schema'
import { Note, Page } from '@fairgarden/delivery/lib/ui/Page'
import type { Crumb } from '@fairgarden/delivery/lib/ui/Trail'
import { LocalePreferences } from './_locales'
import { PrintButton } from './PrintButton'
import styles from './sheet.module.css'

interface Answer {
  words: ReactNode
  note?: ReactNode
}

const OFTEN: Record<Often, Answer> = {
  AsItComes: { words: <LocalePreferences.AsItComes />, note: <LocalePreferences.AsItComesNote /> },
  Weekly: { words: <LocalePreferences.Weekly />, note: <LocalePreferences.WeeklyNote /> },
  Monthly: { words: <LocalePreferences.Monthly />, note: <LocalePreferences.MonthlyNote /> },
  Never: { words: <LocalePreferences.Never />, note: <LocalePreferences.NeverNote /> },
}
/** The same of one group, where each is only a few words. */
const OF_A_GROUP: Record<Often, ReactNode> = { ...(Object.fromEntries(Object.entries(OFTEN).map(([often, { words }]) => [often, words])) as Record<Often, ReactNode>), Never: <LocalePreferences.NotAtAll /> }

const Answers = ({ answers, beside = false }: { answers: readonly Answer[]; beside?: boolean }) => (
  <ul className={beside ? styles.beside : styles.answers}>
    {answers.map(({ words, note }, place) => (
      <li key={place}>
        <span className={styles.box} aria-hidden />
        <span>
          {words}
          {note ? <span className={`${type.typeSmall} ${styles.note}`}>{note}</span> : null}
        </span>
      </li>
    ))}
  </ul>
)

const Question = ({ title, now, children }: { title: ReactNode; now?: ReactNode; children: ReactNode }) => (
  <section className={styles.question}>
    <h2 className={type.typeSubhead}>{title}</h2>
    {now ? <p className={styles.note}>{now}</p> : null}
    {children}
  </section>
)

/** The questions on paper, for anybody who would rather have them in front of them: with their own groups, or with room to write some. */
export async function Sheet({ trail, who, kept, writers, named, paper, url }: { trail: readonly Crumb[]; who?: string; kept?: Choices; writers?: readonly string[]; named: string; paper: boolean; /** Where they can change it, without https:// */ url: string }) {
  const NOW: Record<Often, string> = {
    AsItComes: await LocalePreferences.AsItComes.text(),
    Weekly: await LocalePreferences.Weekly.text(),
    Monthly: await LocalePreferences.Monthly.text(),
    Never: await LocalePreferences.Never.text(),
  }
  const [email, mail, notAtAll] = [await LocalePreferences.ByEmail.text(), await LocalePreferences.OnPaper.text(), await LocalePreferences.NotAtAll.text()]
  return (
    <Page trail={trail} signed title={<LocalePreferences.SheetTitle />} lede={<LocalePreferences.SheetLede />}>
      <div className={styles.screen}>
        <PrintButton>
          <LocalePreferences.SheetPrint />
        </PrintButton>
        <Note>
          <LocalePreferences.SheetPrintNote />
        </Note>
      </div>
      <p className={styles.name}>
        <span className={type.typeFieldLabel}>
          <LocalePreferences.SheetName />
        </span>
        <span className={styles.line}>{who ? <bdi>{who}</bdi> : null}</span>
      </p>
      <Question title={<LocalePreferences.HowOften />} now={kept ? <LocalePreferences.SheetNow answer={NOW[kept.often]} /> : undefined}>
        <Answers answers={Object.values(OFTEN)} />
      </Question>
      {paper ? (
        <Question title={<LocalePreferences.How />} now={kept ? <LocalePreferences.SheetNow answer={kept.method === 'Mail' ? mail : email} /> : undefined}>
          <Answers answers={[{ words: <LocalePreferences.ByEmail />, note: <LocalePreferences.ByEmailNote /> }, { words: <LocalePreferences.OnPaper />, note: <LocalePreferences.OnPaperNote /> }]} />
        </Question>
      ) : null}
      {writers === undefined ? (
        <Question title={<LocalePreferences.SheetGroupsBlank />}>
          <span className={styles.line} />
          <span className={styles.line} />
        </Question>
      ) : writers.length > 0 ? (
        <Question title={<LocalePreferences.SheetGroups />}>
          {writers.map((name) => {
            const often = kept?.groups.find((group) => groupKey(group.name) === groupKey(name))?.often
            return (
              <div key={name} className={styles.group}>
                <h3 className={type.typeFieldLabel}>{name ? <bdi>{name}</bdi> : <LocalePreferences.FromItself name={named} />}</h3>
                {often ? (
                  <p className={styles.note}>
                    <LocalePreferences.SheetNow answer={often === 'Never' ? notAtAll : NOW[often]} />
                  </p>
                ) : null}
                <Answers beside answers={[{ words: <LocalePreferences.LikeTheRest /> }, ...Object.values(OF_A_GROUP).map((words) => ({ words }))]} />
              </div>
            )
          })}
        </Question>
      ) : null}
      <div className={styles.foot}>
        <p>
          <LocalePreferences.Always />
        </p>
        <p>
          <LocalePreferences.SheetPrivate /> <bdi>{url}</bdi>
        </p>
      </div>
    </Page>
  )
}
