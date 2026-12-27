import { describe, expect, it } from 'vitest'
import { BLACKED_OUT, censor, NotCensored } from '@fairgarden/delivery/lib/censor'

const link = 'https://id.11th.garden/verify?token=abc123&to=/home'
const letter = {
  subject: 'Your code is 481 516',
  html: `<p>Your code is <b>481 516</b>, or <a href="${link.replaceAll('&', '&amp;')}">sign in</a>.</p>`,
  text: `Your code is 481 516, or sign in: ${link}`,
}

describe('blacking out what lets somebody in', () => {
  it('leaves a code and a link nowhere: not in the subject, the HTML or the text', () => {
    const kept = censor(letter, ['481 516', link])
    for (const words of [kept.subject, kept.html, kept.text]) {
      expect(words).not.toContain('481 516')
      expect(words).not.toContain('abc123')
      expect(words).toContain(BLACKED_OUT)
    }
    // Everything else is as the app wrote it.
    expect(kept.html).toContain('<p>Your code is <b>')
  })

  it('finds a secret as HTML may write it', () => {
    const html = '<a href="https://id.11th.garden/verify?token=a&#x2b;b&#61;&#61;">Sign in</a>'
    const kept = censor({ subject: 'Hello', html, text: 'https://id.11th.garden/verify?token=a+b==' }, ['a+b=='])
    expect(kept.html).not.toMatch(/a(?:\+|&#x2b;)b/)
    expect(kept.text).not.toContain('a+b==')
  })

  it('finds one that a link has percent-encoded', () => {
    const kept = censor({ subject: 'Hello', html: '<a href="https://x.test/?next=%2Fverify%3Ftoken%3Dabcdef">Go</a> /verify?token=abcdef', text: '/verify?token=abcdef' }, ['/verify?token=abcdef'])
    expect(kept.html).not.toContain('abcdef')
  })

  it('refuses one it cannot find, rather than keep it', () => {
    expect(() => censor(letter, ['999 999'])).toThrow(NotCensored)
    expect(() => censor({ ...letter, text: 'Sign in with the code in the picture.' }, ['481 516'])).toThrow(NotCensored)
  })

  it('leaves alone what has none', () => {
    expect(censor(letter, [])).toEqual(letter)
  })
})
