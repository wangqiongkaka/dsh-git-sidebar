// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { injectTag } from '../tsdown.config.ts'

it('热更新时原位替换插件样式，重复加载不新增标签', () => {
  const load = (css: string) => new Function(injectTag('dsh-git-sidebar', 'sidebar.module.css', css))()
  const selector = 'style[data-plugin-css="dsh-git-sidebar/sidebar.module.css"]'
  load('.branch { width: auto }')
  const tag = document.querySelector(selector)
  load('.branch { width: 100% }')
  load('.branch { width: 100% }')
  expect(document.querySelectorAll(selector)).toHaveLength(1)
  expect(document.querySelector(selector)).toBe(tag)
  expect(tag?.textContent).toBe('.branch { width: 100% }')
})
