import { groupKey, type Choices } from './often.ts'
import { OFTEN, type Often } from './schema.ts'

/** What a form says of how somebody likes to hear from the organization: see `ChoicesForm`. Of nobody else than those who have written to them, whatever else is in it. */
export const choicesFrom = (form: FormData, writers: readonly string[], paper: boolean): Choices => {
  const often = (name: string) => OFTEN.find((each) => each === form.get(name))
  return {
    often: often('often') ?? 'Weekly',
    method: paper && form.get('method') === 'Mail' ? 'Mail' : 'Email',
    groups: Array.from({ length: writers.length }, (_, place) => ({ said: form.get(`writer-${place}`), often: often(`group-${place}`) })).flatMap(({ said, often: each }): { name: string; often: Often }[] => {
      const name = typeof said === 'string' && each && writers.find((writer) => groupKey(writer) === groupKey(said))
      return typeof name === 'string' && each ? [{ name, often: each }] : []
    }),
  }
}
