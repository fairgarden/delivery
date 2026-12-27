import { expect, it } from 'vitest'
import { atEndOf } from '@fairgarden/delivery/lib/at-its-foot'

it.each([
  ['at the end of what is read', '<html><body><p>Hi</p></body></html>', '<html><body><p>Hi</p>!</body></html>'],
  ['however that is written', '<HTML><BODY><P>Hi</P></BODY ></HTML>', '<HTML><BODY><P>Hi</P>!</BODY ></HTML>'],
  ['at the last, where words in it say the same', '<body><!-- </body> --><p>Hi</p></body>', '<body><!-- </body> --><p>Hi</p>!</body>'],
  ['at the end of all of it, where nothing says', '<p>Hi</p>', '<p>Hi</p>!'],
  // In small letters it is two.
  ['after a letter that is longer when it is small', `<body><p>${'İ'.repeat(20)}stanbul</p></body>`, `<body><p>${'İ'.repeat(20)}stanbul</p>!</body>`],
])('puts something %s', (_, html, expected) => expect(atEndOf(html, '!')).toBe(expected))
