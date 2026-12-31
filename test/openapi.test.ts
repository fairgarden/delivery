import { expect, it } from 'vitest'
import { openApiFor } from '@fairgarden/delivery/lib/openapi'

it('says what an app may ask for, and what it is told', () => {
  const { components, paths } = JSON.parse(JSON.stringify(openApiFor({ url: 'https://11th.garden/delivery', issuer: 'https://11th.garden/id' })))
  const { Delivery, Mailing } = components.schemas
  for (const { properties } of [Delivery, Mailing]) {
    expect(Object.keys(properties.spec.properties)).toEqual(expect.arrayContaining(['category', 'digest', 'readBy', 'campaign', 'tags']))
    expect(Object.keys(properties.spec.properties.digest.properties)).toEqual(['title', 'summary', 'html', 'url'])
    expect(properties.spec.properties.digest.required).toEqual(['url'])
  }
  // At a time, another, or not at all.
  for (const { properties } of [Delivery, Mailing]) expect(Object.keys(properties.spec.properties)).toEqual(expect.arrayContaining(['sendAt', 'timeZone']))
  const { patch, delete: takeBack } = paths['/api/v1alpha1/mailings/{name}']
  const { properties: change } = patch.requestBody.content['application/json'].schema
  expect([Object.keys(change.metadata.properties), Object.keys(change.spec.properties)]).toEqual([['name'], ['sendAt']])
  expect(Object.keys(takeBack.responses)).toEqual(['200', '404', '422', 'default'])
  // How many letters, and not whose.
  expect(Object.keys(Mailing.properties.status.properties.letters.properties)).toEqual(['toMail', 'mailed', 'lastMailedOn'])
  expect(Object.keys(Delivery.properties.status.properties)).not.toContain('letters')
  // What somebody chose is said in no word of it.
  expect(Delivery.properties.status.properties.phase.enum).toContain('Handled')
  expect(JSON.stringify([Delivery.properties.status, Mailing.properties.status])).not.toMatch(/"Held"|Unwanted/)
})
