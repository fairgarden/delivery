import { expect, it } from 'vitest'
import { openApiFor } from '@fairgarden/delivery/lib/openapi'

it('says what an app may ask for, and what it is told', () => {
  const { components } = JSON.parse(JSON.stringify(openApiFor({ url: 'https://11th.garden/delivery', issuer: 'https://11th.garden/id' })))
  const { Delivery, Mailing } = components.schemas
  for (const { properties } of [Delivery, Mailing]) {
    expect(Object.keys(properties.spec.properties)).toEqual(expect.arrayContaining(['category', 'digest', 'readBy', 'campaign', 'tags']))
    expect(Object.keys(properties.spec.properties.digest.properties)).toEqual(['title', 'summary', 'html', 'url'])
    expect(properties.spec.properties.digest.required).toEqual(['url'])
  }
  // What somebody chose is said in no word of it.
  expect(Delivery.properties.status.properties.phase.enum).toContain('Handled')
  expect(JSON.stringify([Delivery.properties.status, Mailing.properties.status])).not.toMatch(/"Held"|Unwanted/)
})
