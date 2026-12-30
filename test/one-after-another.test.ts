import { describe, expect, it } from 'vitest'
import { oneAfterAnother } from '@fairgarden/delivery/lib/one-after-another'

const print = (...letters: string[]) => oneAfterAnother(letters, { title: 'Letters & <more>' })
/** What is in each, and what is around them. */
const parts = (document: string) => ({ each: [...document.matchAll(/<template shadowrootmode="open">([\s\S]*?)<\/template>/g)].map((found) => found[1]), around: document.replace(/<template[\s\S]*?<\/template>/g, '…') })

describe('letters printed together', () => {
  it('are each in a place of its own, from the top of a page', () => {
    const { each, around } = parts(print('<!doctype html><html lang="es"><head><title>Uno</title><style>p{color:red}</style></head><body class="a" style="margin:0"><p>Hola &amp; adiós</p></body></html>', '<p>Two</p>'))
    expect(each).toEqual([
      '<style>fg-html,fg-body{display:block}fg-body{margin:8px}p{color:red}</style><fg-html lang="es"><fg-body class="a" style="margin:0"><p>Hola &amp; adi&#xf3;s</p></fg-body></fg-html>',
      '<style>fg-html,fg-body{display:block}fg-body{margin:8px}</style><fg-html><fg-body><p>Two</p></fg-body></fg-html>',
    ])
    expect(around).toContain('.letter+.letter{break-before:page}')
    // Nor is anything of one, wherever it puts that, on another's page; and it is as wide as what is in it, for nothing of that to be cut off.
    expect(around).toContain('.letter{contain:paint;min-inline-size:min-content}')
    expect(around).toContain('<title>Letters &amp; &lt;more></title>')
    expect(around).toContain('<body><div class="letter">…</div><div class="letter">…</div></body>')
  })

  it('have styles that say html, body and :root of the letter alone', () => {
    const css = (own: string) => /margin:8px\}([\s\S]*?)<\/style>/.exec(parts(print(`<style>${own}</style><p>x</p>`)).each[0])![1]
    expect(css(':root{--ink:#111}html body>p,body.wide,BODY{margin:0}')).toBe('fg-html{--ink:#111}fg-html fg-body>p,fg-body.wide,fg-body{margin:0}')
    expect(css('.body,#html,p.body-text,[data-body="body"]{x:y}')).toBe('.body,#html,p.body-text,[data-body="body"]{x:y}')
    expect(css('/* a } comment */ p::before{content:"} body {"}')).toBe('p::before{content:"} body {"}')
    expect(css('@media print{body{color:black}.no{display:none}}')).toBe('@media print{fg-body{color:black}.no{display:none}}')
    expect(css('@keyframes a{from{top:0}to{top:1px}}:is(html,body) p{x:y}')).toBe('@keyframes a{from{top:0}to{top:1px}}:is(fg-html,fg-body) p{x:y}')
  })

  it('have their fonts from the document, once, and each its own page', () => {
    const letter = '<style>@font-face{font-family:Serif;src:url(data:font/woff2;base64,AA==)}@media print{@page{size:letter;margin:1in}@page :first{margin-top:2in}}p{x:y}</style><p>x</p>'
    const { each, around } = parts(print(letter, letter, '<p>plain</p>', '<style media="print">@page{margin:0}@page wide{size:landscape}p{z:z}</style><p>y</p>'))
    expect(around.match(/@font-face/g)).toHaveLength(1)
    expect(around).toContain('@page letter-1{size:letter;margin:1in}@page letter-1:first{margin-top:2in}')
    expect(around).toContain('@page letter-3{margin:0}@page wide{size:landscape}')
    expect(around.match(/<div class="letter"[^>]*>/g)).toEqual(['<div class="letter" style="page:letter-1">', '<div class="letter" style="page:letter-1">', '<div class="letter">', '<div class="letter" style="page:letter-3">'])
    expect(each[3]).toContain('@media print{p{z:z}}')
  })

  it('cannot end one another, whatever is in one', () => {
    const { each } = parts(print('<div>One</template></fg-body><script>alert(1)</script><template><p>no</p></template></div><!-- <p>note</p> -->', '<style>p{content:"</style><p title="&quot;>">Two'))
    expect(each).toHaveLength(2)
    expect(each[0]).toContain('<div>One</div>')
    expect(each[0]).not.toMatch(/alert|no<|note/)
    expect(each[1]).toContain('Two')
  })
})
