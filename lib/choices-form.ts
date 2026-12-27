import { groupKey, type Choices } from './often.ts'
import { OFTEN, type Choice } from './schema.ts'

/** What a form says of how somebody likes to hear from the organization: see `ChoicesForm`. Of nobody else than those who have written to them, and nothing else than they wrote about, whatever else is in it. */
export const choicesFrom = (form: FormData, { writers, topics }: { writers: readonly string[]; topics: readonly string[] }, paper: boolean): Choices => {
  const often = (name: string) => OFTEN.find((each) => each === form.get(name))
  const each = (named: string, answer: string, names: readonly string[]): Choice[] =>
    Array.from({ length: names.length }, (_, place) => ({ said: form.get(`${named}-${place}`), chosen: often(`${answer}-${place}`) })).flatMap(({ said, chosen }) => {
      const name = typeof said === 'string' && chosen && names.find((one) => groupKey(one) === groupKey(said))
      return typeof name === 'string' && chosen ? [{ name, often: chosen }] : []
    })
  return {
    often: often('often') ?? 'Weekly',
    method: paper && form.get('method') === 'Mail' ? 'Mail' : 'Email',
    groups: each('writer', 'group', writers),
    tags: each('about', 'topic', topics),
  }
}
