// Public issue #1113, comments 8027911228 (list), 7167304799 (active link),
// 7910397675 (response IDs). See docs/agent_guides/public-sample.md.
export const publicSamplePath = '/app/0000000000000001'

export function publicSampleHistory(): string {
  // The first row's observed subtree is repeated. IDs, text and current row are synthetic.
  const rows = Array.from({ length: 29 }, (_, index) => {
    const id = (index + 1).toString(16).padStart(16, '0')
    return `<div data-test-id="conversation">
      <a href="/app/${id}" data-conversation-id="c_${id}" data-base-ui-tooltip-trigger${index ? '' : ' aria-current="page"'}>
        <span><div><span data-test-id="conversation-title"><bdi>Fixture ${index + 1}</bdi></span></div></span>
      </a>
      <div><div>
        <div aria-hidden="true"><span aria-hidden="true"></span></div>
        <button aria-expanded="false" aria-haspopup="menu" data-test-id="actions-menu-button">…</button>
      </div></div>
    </div>`
  }).join('\n')

  // Retain the reported ancestor path, omitting truncated sibling subtrees.
  // Scroll geometry and the join to modern.html are inferred.
  return `<nav>
    <div role="presentation" data-has-overflow-y>
      <div data-id data-has-overflow-y style="height:560px;overflow:auto">
        <div role="presentation" data-has-overflow-y>
          <div><div><div><section>
            <div aria-hidden="false"><div><div><div><nav>${rows}</nav></div></div></div></div>
          </section></div></div></div>
        </div>
      </div>
    </div>
  </nav>`
}
