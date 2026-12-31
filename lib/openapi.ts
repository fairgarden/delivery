import { z } from 'zod'
import { API_VERSION, DeliverySpec, MailingChange, MailingSpec } from './api.ts'
import { PHASES, REASONS } from './schema.ts'
import { TOKEN_TYPE as MESSAGE_TOKEN_TYPE } from './handoff.ts'
import { REQUEST_TOKEN_TYPE } from './services.ts'
import type { Site } from './site.ts'

/**
 * The OpenAPI 3.1 document for this service's API on a site: having something
 * sent to somebody, or to many people, at once or at a time, asking what became
 * of it, taking it back, reading what people wrote back, and replacing the keys
 * this service signs in to the id service with; and for what an app has itself,
 * to be given that as it comes. The schema of what is sent is the one it is
 * checked against, so the two cannot drift.
 */

const schemaOf = (schema: z.ZodType) => {
  const { $schema: _draft, ...rest } = z.toJSONSchema(schema, { io: 'input' })
  return rest
}

const object = (kind: string, spec: unknown, status: Record<string, unknown>) => ({
  type: 'object',
  required: ['spec'],
  properties: {
    apiVersion: { const: API_VERSION },
    kind: { const: kind },
    metadata: { type: 'object', readOnly: true, properties: { name: { type: 'string' }, creationTimestamp: { type: 'string', format: 'date-time' } } },
    spec,
    status: { type: 'object', readOnly: true, properties: status },
  },
})

export const openApiFor = ({ url, issuer }: Pick<Site, 'url' | 'issuer'>) => {
  const status = { $ref: `${issuer}/api/openapi/v3#/components/schemas/Status` }
  const json = (schema: unknown) => ({ 'application/json': { schema } })
  const error = { description: 'An error', content: json(status) }
  const delivery = { $ref: '#/components/schemas/Delivery' }
  const mailing = { $ref: '#/components/schemas/Mailing' }
  const message = { $ref: '#/components/schemas/IncomingMessage' }
  const named = { name: 'name', in: 'path', required: true, schema: { type: 'string' } }
  const rotation = { $ref: '#/components/schemas/KeyRotation' }
  const kindOf = (kind: string) => ({ group: 'delivery.fairgarden.org', version: 'v1alpha1', kind })
  return {
    openapi: '3.1.0',
    info: { title: 'Delivery', version: 'v1alpha1', description: 'Has something reach a member of the organization, by email, by post or in person, without the app that sends it learning where they are.' },
    servers: [{ url }],
    paths: {
      '/api/v1alpha1/deliveries': {
        post: {
          operationId: 'createDelivery',
          summary: 'Send something to somebody',
          description:
            'An email is sent while the app waits, and `status.phase` says whether it went: `Waiting` is one that is kept, and goes as soon as it can. Anything on paper waits for whoever looks after deliveries. What `spec.category` says can wait goes as often as each person likes, in a digest that has `spec.digest` of it: `Handled`. It is from the organization’s address for this app, with `spec.from.name` before it, and an answer to it comes back to the app: see `IncomingMessage`. Whatever `spec.secrets` names is blacked out in what is kept, wherever `subject`, `html` and `text` have it; one that is not found in `html`, or in `text`, is refused, and nothing is sent. The same `spec.idempotencyKey` again answers with what was made the first time. With `spec.sendAt` an email waits for that, and a letter does not.',
          security: [{ app: [] }],
          requestBody: { required: true, content: json(delivery) },
          responses: {
            200: { description: 'It was sent before, by this `spec.idempotencyKey`', content: json(delivery) },
            201: { description: 'Taken', content: json(delivery) },
            default: error,
          },
          'x-kubernetes-action': 'create',
          'x-kubernetes-group-version-kind': kindOf('Delivery'),
        },
      },
      '/api/v1alpha1/deliveries/{name}': {
        get: {
          operationId: 'readDelivery',
          summary: 'What became of something this app sent',
          description: 'Where it went is not said, nor what was written there: only how far along it is.',
          security: [{ app: [] }],
          parameters: [named],
          responses: { 200: { description: 'The delivery', content: json(delivery) }, default: error },
          'x-kubernetes-action': 'get',
          'x-kubernetes-group-version-kind': kindOf('Delivery'),
        },
      },
      '/api/v1alpha1/mailings': {
        post: {
          operationId: 'createMailing',
          summary: 'Send the same to many people',
          description:
            'One email to each of `spec.recipients`, with what is theirs wherever `{{name}}` is. The answer comes once they are all kept, and before any is sent: they go out a few each second, after whatever is for one person. Where somebody lacks a value the letter has a place for, it is refused, and goes to nobody. The list, and who wants no more of it, is the app’s to keep. With `spec.sendAt` the emails wait for that, while there is a letter to print and mail from the start for whoever would rather have it on paper: `status.letters` says how many. What says that the app may write to each person has to be good until then.',
          security: [{ app: [] }],
          requestBody: { required: true, content: json(mailing) },
          responses: {
            200: { description: 'It was sent before, by this `spec.idempotencyKey`', content: json(mailing) },
            201: { description: 'Taken', content: json(mailing) },
            default: error,
          },
          'x-kubernetes-action': 'create',
          'x-kubernetes-group-version-kind': kindOf('Mailing'),
        },
      },
      '/api/v1alpha1/mailings/{name}': {
        get: {
          operationId: 'readMailing',
          summary: 'How far along a mailing is',
          security: [{ app: [] }],
          parameters: [named],
          responses: { 200: { description: 'The mailing, with how many people each thing is so of', content: json(mailing) }, default: error },
          'x-kubernetes-action': 'get',
          'x-kubernetes-group-version-kind': kindOf('Mailing'),
        },
        patch: {
          operationId: 'changeMailing',
          summary: 'Another time for one that waits for its own',
          description:
            'Another `spec.sendAt`, and nothing else, while any of it still waits. Letters stay as they are. `metadata.name` says which mailing it is, as the address does, since the body alone is signed. The mailing’s `spec.idempotencyKey` still stands for what was asked for first.',
          security: [{ app: [] }],
          parameters: [named],
          requestBody: {
            required: true,
            content: json(schemaOf(MailingChange)),
          },
          responses: {
            200: { description: 'The mailing, with its new time', content: json(mailing) },
            404: { description: 'This app has no such mailing', content: json(status) },
            409: { description: 'It waits for its time no more: it went at once, has gone, or was taken back', content: json(status) },
            422: { description: 'It cannot go then: that is too far ahead, or not before its `readBy` or `expiresAt`, or what the app signed for each person is not good for that long', content: json(status) },
            default: error,
          },
          'x-kubernetes-action': 'patch',
          'x-kubernetes-group-version-kind': kindOf('Mailing'),
        },
        delete: {
          operationId: 'takeBackMailing',
          summary: 'Take back whatever of a mailing has not gone',
          description:
            'Emails that wait do not go, and letters that nobody has mailed are not to be. `status.takenBack` says how many that was, and `status.gone` how many had gone by then, by email or by mail. It is still there to be read, and to do it again changes nothing and answers the same. It is so of what went at once too. Not of news, `CanWait`, which only whoever looks after deliveries stops: how many have it already says who hears from the organization often. What is signed for this is `DELETE mailings/{name}`.',
          security: [{ app: [] }],
          parameters: [named],
          responses: {
            200: { description: 'The mailing, as it stands now', content: json(mailing) },
            404: { description: 'This app has no such mailing', content: json(status) },
            422: { description: 'It is news', content: json(status) },
            default: error,
          },
          'x-kubernetes-action': 'delete',
          'x-kubernetes-group-version-kind': kindOf('Mailing'),
        },
      },
      '/api/v1alpha1/mailings/{name}/deliveries': {
        get: {
          operationId: 'listMailingDeliveries',
          summary: 'What became of each person’s',
          description: 'A hundred at a time, each a Delivery with its `spec.recipient.account`. Where there are more, `metadata.continue` is what to ask for the next ones with.',
          security: [{ app: [] }],
          parameters: [named, { name: 'continue', in: 'query', schema: { type: 'string' } }],
          responses: {
            200: {
              description: 'The deliveries',
              content: json({ type: 'object', properties: { kind: { const: 'DeliveryList' }, metadata: { type: 'object', properties: { continue: { type: 'string' } } }, items: { type: 'array', items: delivery } } }),
            },
            default: error,
          },
          'x-kubernetes-action': 'list',
          'x-kubernetes-group-version-kind': kindOf('Delivery'),
        },
      },
      '/api/v1alpha1/incomingmessages': {
        get: {
          operationId: 'listIncomingMessages',
          summary: 'What people wrote to this app',
          description: 'The latest first, fifty at a time, without what each says. Where there are more, `metadata.continue` is what to ask for the next ones with.',
          security: [{ app: [] }],
          parameters: [{ name: 'continue', in: 'query', schema: { type: 'string' } }],
          responses: {
            200: {
              description: 'The messages',
              content: json({ type: 'object', properties: { kind: { const: 'IncomingMessageList' }, metadata: { type: 'object', properties: { continue: { type: 'string' } } }, items: { type: 'array', items: message } } }),
            },
            default: error,
          },
          'x-kubernetes-action': 'list',
          'x-kubernetes-group-version-kind': kindOf('IncomingMessage'),
        },
      },
      '/api/v1alpha1/incomingmessages/{name}': {
        get: {
          operationId: 'readIncomingMessage',
          summary: 'One of them, with what it says',
          description: 'Having asked for it the app has it, and is not given it again.',
          security: [{ app: [] }],
          parameters: [named],
          responses: { 200: { description: 'The message', content: json(message) }, default: error },
          'x-kubernetes-action': 'get',
          'x-kubernetes-group-version-kind': kindOf('IncomingMessage'),
        },
      },
      '/api/v1alpha1/incomingmessages/{name}/files/{place}': {
        get: {
          operationId: 'readIncomingMessageFile',
          summary: 'Something that came with one',
          description: 'By its place among `spec.files`, from 0. It is from anybody at all, whatever it says it is.',
          security: [{ app: [] }],
          parameters: [named, { name: 'place', in: 'path', required: true, schema: { type: 'integer', minimum: 0 } }],
          responses: { 200: { description: 'The file', content: { 'application/octet-stream': {} } }, default: error },
        },
      },
      '/api/v1alpha1/keyrotations': {
        post: {
          operationId: 'createKeyRotation',
          summary: 'Replace the keys this service signs in to the id service with, before their time',
          description:
            'This site’s, or every site’s. The next is made when somebody next signs in, published for a day and then used; with `spec.retire`, for keys that may have leaked, they are gone at once. Authorized by `FG_OPERATOR_TOKEN`, each value of which works once.',
          security: [{ operator: [] }],
          requestBody: { required: true, content: json(rotation) },
          responses: { 201: { description: 'Replaced, in `status.replaced`', content: json(rotation) }, default: error },
          'x-kubernetes-action': 'create',
          'x-kubernetes-group-version-kind': kindOf('KeyRotation'),
        },
      },
    },
    webhooks: {
      incomingMessage: {
        post: {
          operationId: 'giveIncomingMessage',
          summary: 'What this service sends an app, when somebody wrote to it',
          description:
            'To `<app>/api/v1alpha1/incomingmessages`, which an app has if it has any use for mail. It says 2xx once it has the message. With 404, 405, 410, 422, or 501 the message is left to whoever looks after deliveries; with anything else, or nothing, it is given again later, for two days. The same one can come twice, by the same `metadata.name`.',
          security: [{ delivery: [] }],
          requestBody: { required: true, content: json(message) },
          responses: { '2XX': { description: 'The app has it' } },
        },
      },
    },
    components: {
      securitySchemes: {
        app: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description: `A JWT of the type \`${REQUEST_TOKEN_TYPE}\`, signed with one of the keys at the app’s own \`/auth/jwks\`: from its URL (\`iss\`), to this service’s (\`aud\`), for a minute (\`iat\`, \`exp\`) and for one request (\`jti\`). Its \`digest\` is the SHA-256 of the body, in base64url; or, asking for something, of what comes after \`/api/v1alpha1/\` in the path: \`deliveries/{name}\`, say. Taking a mailing back, that has \`DELETE \` before it: \`DELETE mailings/{name}\`.`,
        },
        delivery: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description: `A JWT of the type \`${MESSAGE_TOKEN_TYPE}\`, signed with one of the keys at this service’s \`/auth/jwks\`: from its URL (\`iss\`), to the app’s (\`aud\`), for a minute and once. Its \`digest\` is the SHA-256 of the body, in base64url.`,
        },
        operator: { type: 'http', scheme: 'bearer', description: '`FG_OPERATOR_TOKEN`' },
      },
      schemas: {
        Delivery: object('Delivery', schemaOf(DeliverySpec), {
          phase: { enum: [...PHASES.filter((phase) => phase !== 'Held'), 'Handled'], description: '`Handled` is news, with `spec.category` of `CanWait`, always: whoever it is for gets it as often as they like to hear from the organization, or not at all, and which of those is not said, nor what came of it.' },
          method: { enum: ['Email', 'Mail', 'CertifiedMail', 'InPerson'], description: 'How it goes now: whoever looks after deliveries can send it another way, and some people have theirs on paper. Left out until it has gone where it is `Required` or one of a mailing: how many are letters is said, and not whose.' },
          reason: { enum: REASONS.filter((reason) => reason !== 'Unwanted'), description: 'Why it did not arrive. `TakenBack` is one that did not go after all, as the app or somebody here had it.' },
          sentOn: { type: 'string', format: 'date' },
          receivedOn: { type: 'string', format: 'date' },
          openedAt: { type: 'string', format: 'date-time', description: 'When it was opened first, roughly, with `spec.trackOpens`. Not of news.' },
          mailing: { type: 'string', description: 'The mailing it is one of.' },
        }),
        Mailing: object('Mailing', schemaOf(MailingSpec), {
          total: { type: 'integer', description: 'How many people it is for.' },
          waiting: { type: 'integer', description: 'It has yet to go to them: by email, or as a letter that nobody has mailed.' },
          lastSentAt: { type: 'string', format: 'date-time', description: 'When the last of the emails went. Left out until one has, and of news.' },
          handled: { type: 'integer', description: 'Seen to, for news: in place of everything but `cancelled`, as how each person gets it, and whether, is not said.' },
          sent: { type: 'integer', description: 'Sent, with nothing that says it arrived.' },
          delivered: { type: 'integer' },
          failed: { type: 'integer' },
          cancelled: { type: 'integer', description: 'Kept from going by whoever looks after deliveries, or taken back. For news, of ten people or more.' },
          opened: { type: 'integer', description: 'How many opened it, roughly, with `spec.trackOpens`. For news, of ten people or more.' },
          letters: {
            type: 'object',
            description: 'How many letters there are, for those who get it on paper. Whose they are is not said. Of news, only with `spec.sendAt`.',
            properties: {
              toMail: { type: 'integer', description: 'Still to be printed and mailed.' },
              mailed: { type: 'integer', description: 'Mailed already.' },
              lastMailedOn: { type: 'string', format: 'date', description: 'The day the last of them was mailed, as whoever mailed it says. Left out until one is, and of news.' },
            },
          },
          takenBack: { type: 'integer', description: 'How many people do not get it after all. In the answer to `DELETE` alone.' },
          gone: { type: 'integer', description: 'How many it had gone to by then. In the answer to `DELETE` alone.' },
        }),
        IncomingMessage: object(
          'IncomingMessage',
          {
            type: 'object',
            properties: {
              from: { type: 'object', description: 'Who wrote it. Never their address: to answer, name the message in `spec.recipient.message` of a Delivery.', properties: { account: { type: 'string', description: 'Whose account it is, where it answers something that was sent there.' }, name: { type: 'string', description: 'What they call themselves.' } } },
              mailbox: { type: 'string', description: 'Which of the app’s own mailboxes it is for, as `spec.from.mailbox` named it.' },
              subject: { type: 'string' },
              html: { type: 'string', description: 'As they wrote it: not to be shown where anything in it could run.' },
              text: { type: 'string' },
              files: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, contentType: { type: 'string' }, size: { type: 'integer' }, url: { type: 'string', format: 'uri' } } } },
              inReplyTo: { type: 'object', description: 'What it answers.', properties: { delivery: { type: 'string' }, idempotencyKey: { type: 'string', description: 'The app’s own name for that.' }, mailing: { type: 'string', description: 'The mailing that was one of.' } } },
              forged: { type: 'boolean', description: 'The mail server that took it in found that it is not from whom it says.' },
              automatic: { type: 'boolean', description: 'A program wrote it: that somebody is away, say.' },
            },
          },
          {}
        ),
        KeyRotation: object('KeyRotation', { type: 'object', properties: { retire: { type: 'boolean', default: false }, allTenants: { type: 'boolean', default: false } } }, {
          replaced: { type: 'array', items: { type: 'object', properties: { tenant: { type: 'string' }, name: { type: 'string' } } } },
        }),
      },
    },
  }
}
