import { describe, expect, it } from 'vitest'
import { DeliverySpec, MailingSpec } from '@fairgarden/delivery/lib/api'
import { writeDigest, type Digest } from '@fairgarden/delivery/lib/digest-email'
import { addressesIn, readDigestHtml } from '@fairgarden/delivery/lib/digest-html'

/** Not looked at until it is taken: see `proofs.ts`. */
const proof = 'a.b.c'
const news = { recipient: { account: 'rosa', proof }, subject: 'Compost', html: '<p>All of it</p>', text: 'All of it', category: 'CanWait' }
const url = 'https://members.garden.test/news/compost'
const wrongWith = (html: string) => DeliverySpec.safeParse({ ...news, digest: { html, url } }).error?.issues.map(({ path, message }) => `${path.join('.')}: ${message}`) ?? []

const entry = { required: false, title: 'New compost bins', url, text: 'All of it', from: 'Garden Committee', on: new Date('2027-01-13'), readBy: null }
const digest = (entries: Digest['entries']): Digest => ({ name: 'Test Garden', address: [], entries, often: 'Weekly', on: new Date('2027-01-18'), locale: 'en', paper: false, chooseUrl: 'https://garden.test/preferences', stopUrl: 'https://garden.test/preferences/stop/x' })

describe('an app’s own words for a digest', () => {
  it('are read for what each thing is', () => {
    expect(readDigestHtml(`There are <b>three</b>
      now.<p>One to <em>fill</em>,<br>one to <a href="${url}?a=1&amp;b=2">turn &amp; <strong>wait</strong></a>.</p><p> </p>
      <ol><li><p>Brown</p><p>Dry</p></li><li>Green</li></ol><!-- for later --><img src="https://garden.test/a.jpg" alt="The bins" width="600" height="400">`)).toEqual({
      wrong: [],
      blocks: [
        { kind: 'words', of: ['There are ', { kind: 'strong', of: ['three'] }, ' now.'] },
        { kind: 'words', of: ['One to ', { kind: 'em', of: ['fill'] }, ',', { kind: 'break' }, 'one to ', { kind: 'link', url: `${url}?a=1&b=2`, of: ['turn & ', { kind: 'strong', of: ['wait'] }] }, '.'] },
        { kind: 'number', items: [['Brown', { kind: 'break' }, 'Dry'], ['Green']] },
        { kind: 'picture', src: 'https://garden.test/a.jpg', alt: 'The bins', width: 600, height: 400 },
      ],
    })
  })

  it.each([
    ['<table><tr><td>One</td></tr></table>', '<table> is not among what a digest has'],
    ['<h2>News</h2>', '<h2> is not among'],
    ['<p>One</p><script>alert(1)</script>', '<script> is not among'],
    ['<p>One</p><style>p { color: red }</style>', '<style> is not among'],
    ['<p>One</p><constructor>two</constructor>', '<constructor> is not among'],
    [`<p>One</p><${'x'.repeat(40)}>two</p>`, 'a tag by that name is not among'],
    ['<!doctype html><p>One</p>', 'a part of a page'],
    ['<p style="color: red">One</p>', '<p> has something in it'],
    [`<p><a href="${url}" onclick="alert(1)">One</a></p>`, '<a> has more than its href'],
    ['<p>One <img src="https://garden.test/a.jpg" alt="" width="1" height="1"></p>', '<img> cannot be inside'],
    ['<ul><li>One<ul><li>Two</li></ul></li></ul>', '<ul> cannot be inside'],
    ['<ul>One</ul><p>Two</p>', '<ul> has nothing in it but <li>'],
    ['<p>One <a>two</a></p>', 'it has no href'],
    ['<p>One <a href="javascript:alert(1)">two</a></p>', 'A link in it is not a whole https:// address'],
    ['<p>One <a href="/news">two</a></p>', 'A link in it is not a whole https:// address'],
    ['<p>One</p><img src="data:image/gif;base64,R0lGOD" alt="" width="1" height="1">', 'A picture in it is not at a whole https:// address'],
    ['<p>One</p><img src="https://garden.test/a.jpg" width="1" height="1">', '<img> has no alt'],
    ['<p>One</p><img src="https://garden.test/a.jpg" alt="" width="100%" height="9000">', '<img> says its width and its height'],
    ['<img src="https://garden.test/a.jpg" alt="The bins" width="600" height="400">', 'It says nothing in words'],
    ['<p> <strong> </strong> </p>', 'It says nothing in words'],
    [`<p>${'<em>'.repeat(300)}One${'</em>'.repeat(300)}</p>`, 'too many things inside one another'],
    [`<p>${'a'.repeat(5_000)}</p>`, 'Too big'],
  ])('are refused with what is wrong with them: %s', (html, said) => {
    const wrong = wrongWith(html)
    expect(wrong).toEqual(wrong.filter((each) => each.startsWith('digest.html: ')))
    expect(wrong.join(' ')).toContain(said)
    expect(wrong.join(' ')).not.toContain('alert')
  })

  it('are there or a summary is, and not both', () => {
    for (const said of [{}, { summary: 'One', html: '<p>One</p>' }]) expect(DeliverySpec.safeParse({ ...news, digest: { ...said, url } }).success).toBe(false)
    for (const said of [{ summary: 'One' }, { html: '<p>One</p>' }]) expect(DeliverySpec.safeParse({ ...news, digest: { ...said, url } }).success).toBe(true)
  })

  it('have a place for what is somebody’s own, though never in a picture', () => {
    const { recipient: _, ...letter } = news
    const mailing = (html: string) => MailingSpec.safeParse({ ...letter, recipients: [{ account: 'rosa', proof, values: { id: '1' } }], digest: { html, url } })
    expect(mailing('<p>Hello <a href="https://garden.test/{{id}}">{{id}}</a></p>').success).toBe(true)
    expect(mailing('<p>One</p><img src="https://garden.test/{{id}}.gif" alt="" width="1" height="1">').error?.issues[0].message).toMatch(/^A picture is the same for everybody/)
    // One that is not somebody's own is looked at right away.
    expect(mailing('<p><a href="http://garden.test">one</a></p>').success).toBe(false)
  })

  it('look as the rest of the digest does', async () => {
    const { html, text } = await writeDigest(digest([{ ...entry, html: `<p>There are <strong>three</strong> now, &lt;all&gt; new.</p><ul><li>One to <a href="${url}?a=1&amp;b=2">fill</a></li><li>One to turn</li></ul><img src="https://garden.test/a.jpg" alt="The bins" width="600" height="400">` }]))
    for (const said of ['<strong>three</strong>', '&lt;all&gt; new.', `${url}?a=1&amp;b=2`, 'src="https://garden.test/a.jpg"', 'alt="The bins"', 'Garden Committee']) expect(html).toContain(said)
    expect(html.match(/<li /g)).toHaveLength(2)
    expect(html).toMatch(/<ul class="[^"]+" style="[^"]*font-size/)
    for (const said of ['There are three now, <all> new.', '* One to fill', `${url}?a=1&b=2`]) expect(text).toContain(said)
    // Whatever was kept, nothing in it goes anywhere but to a page.
    const { html: other } = await writeDigest(digest([{ ...entry, html: '<p>One <a href="javascript:alert(1)">two</a></p>' }]))
    expect(other).toContain('two')
    expect(other).not.toContain('javascript:')
  })

  it('are only how each begins where all of them would be cut off', async () => {
    const paragraph = `<p>${'Leaves, and what is left of the kitchen. '.repeat(20)}</p>`
    const many = Array.from({ length: 40 }, (_, place) => ({ ...entry, title: `Thing ${place}`, html: `<p>Begins ${place}.</p>${paragraph.repeat(5)}` }))
    const { html, text } = await writeDigest(digest(many))
    expect(Buffer.byteLength(html)).toBeLessThan(96 * 1024)
    for (const said of ['Begins 0.', 'Begins 39.', 'Thing 39']) expect([html, text].every((each) => each?.includes(said))).toBe(true)
    expect(html).not.toContain('Leaves')
  })
})

it('says where everything in it goes', () => {
  expect(addressesIn(readDigestHtml('<p><em><a href="https://a.test/1">1</a></em></p><ul><li><a href="https://a.test/2">2</a></li></ul><img src="https://a.test/3" alt="" width="1" height="1">').blocks)).toEqual({ links: ['https://a.test/1', 'https://a.test/2'], pictures: ['https://a.test/3'] })
})
