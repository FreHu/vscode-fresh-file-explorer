import assert from 'node:assert/strict'
import { test } from 'node:test'
import { commitMessageHtml } from './commitMarkdown'

test('the body renders as markdown, the subject inline', () => {
  const { subject, body } = commitMessageHtml('Fix `cart` totals\n\nThe total ignored **coupons**.\n\n- one\n- two')
  assert.equal(subject, 'Fix <code>cart</code> totals')
  assert.match(body, /<strong>coupons<\/strong>/)
  assert.match(body, /<ul>\n<li>one<\/li>/)
})

test('hard-wrapped body lines join into one paragraph', () => {
  assert.equal(commitMessageHtml('S\n\nfirst line\nsecond line').body, '<p>first line\nsecond line</p>\n')
})

test('raw HTML, links and images from a message never become live markup', () => {
  const { subject, body } = commitMessageHtml('<img src=x onerror=alert(1)>\n\n<script>alert(1)</script>\n\n[go](javascript:alert(1)) ![x](http://evil/p.png)')
  assert.doesNotMatch(subject + body, /<(img|script|a)\b/)
  assert.match(subject, /&lt;img src=x onerror=alert\(1\)&gt;/)
  assert.match(body, /<span class="link" title="javascript:alert\(1\)">go<\/span>/)
})

test('a subject alone has no body', () => {
  assert.deepEqual(commitMessageHtml('Only a subject'), { subject: 'Only a subject', body: '' })
})
