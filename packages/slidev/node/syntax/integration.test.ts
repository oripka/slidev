import type MagicString from 'magic-string-stack'
import path from 'node:path'
import MarkdownExit from 'markdown-exit'
import * as shiki from 'shiki'
import { expect, it } from 'vitest'
import { useMarkdownItPlugins } from '.'

it('all syntax combined', async () => {
  const md = MarkdownExit({ html: true })
  const map = new Map<string, MagicString>()

  await useMarkdownItPlugins(md, {
    userRoot: path.join(__dirname, '../../../../test/fixtures/'),
    data: {
      watchFiles: {},
      slides: [{
        index: 0,
        source: { filepath: path.join(__dirname, '../../../../test/fixtures/test.md') },
      }],
      config: {},
      features: { katex: true },
    },
    utils: {
      shiki,
      shikiOptions: { theme: 'nord' },
      katexOptions: {},
    },
  } as any, map, [])

  const result = await md.renderAsync(`
# Slide Title

Default content with [internal link](#1) and [external](https://example.com)

Inline code: \`{{ code }}\` and math: $x^2$

::right::

<v-drag>Draggable content</v-drag>

$$ {1}
x^2
$$

::right::

<style>
.custom { color: blue; }
</style>

- item
   <<< @/snippets/snippet.ts#snippet {1}

\`\`\` [filename.ts]{1,2|3}{maxHeight:'200px'}
This is code block with:
- ::slot:: markers
- {{$math$}}
- <<< snippets
Should not transform
\`\`\`

text1
::bottom::
text2

\`\`\`mermaid {scale:0.5}
graph TD
  A --> B
\`\`\`

1. foo
   \`\`\`ts {1}
   b = 2
   \`\`\`

`, { id: 'slides.md__slidev_1.md' })

  expect(result).toMatchInlineSnapshot(`
    "<h1>Slide Title</h1>
    <p>Default content with <Link to="#1">internal link</Link> and <a href="https://example.com" target="_blank">external</a></p>
    <p>Inline code: <code v-pre>{{ code }}</code> and math: <span class="katex"><span class="katex-mathml"><math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><mrow><msup><mi>x</mi><mn>2</mn></msup></mrow><annotation encoding="application/x-tex">x^2</annotation></semantics></math></span><span class="katex-html" aria-hidden="true"><span class="base"><span class="strut" style="height:0.8141em;"></span><span class="mord"><span class="mord mathnormal">x</span><span class="msupsub"><span class="vlist-t"><span class="vlist-r"><span class="vlist" style="height:0.8141em;"><span style="top:-3.063em;margin-right:0.05em;"><span class="pstrut" style="height:2.7em;"></span><span class="sizing reset-size6 size3 mtight"><span class="mord mtight">2</span></span></span></span></span></span></span></span></span></span></span></p>

    <template v-slot:right="slotProps">
    <p><v-drag :markdownSource="[9,10,0]">Draggable content</v-drag></p>
    <KaTexBlockWrapper  :ranges='["1"]'><p><span class="katex-display"><span class="katex"><span class="katex-mathml"><math xmlns="http://www.w3.org/1998/Math/MathML" display="block"><semantics><mrow><msup><mi>x</mi><mn>2</mn></msup></mrow><annotation encoding="application/x-tex">x^2
    </annotation></semantics></math></span><span class="katex-html" aria-hidden="true"><span class="base"><span class="strut" style="height:0.8641em;"></span><span class="mord"><span class="mord mathnormal">x</span><span class="msupsub"><span class="vlist-t"><span class="vlist-r"><span class="vlist" style="height:0.8641em;"><span style="top:-3.113em;margin-right:0.05em;"><span class="pstrut" style="height:2.7em;"></span><span class="sizing reset-size6 size3 mtight"><span class="mord mtight">2</span></span></span></span></span></span></span></span></span></span></span></span></p></KaTexBlockWrapper>

    </template>

    <template v-slot:right="slotProps">
    <style scoped>
    .custom { color: blue; }
    </style>
    <ul>
    <li>item<CodeBlockWrapper  title="" :ranges='["1"]'><pre class="shiki nord slidev-code" style="background-color:#2e3440ff;color:#d8dee9ff"><code class="language-ts"><span class="line"><span style="color:#81A1C1">function</span><span style="color:#88C0D0"> _foo</span><span style="color:#ECEFF4">()</span><span style="color:#ECEFF4"> {</span></span>
    <span class="line"><span style="color:#616E88">  // ...</span></span>
    <span class="line"><span style="color:#ECEFF4">}</span></span></code></pre>
    </CodeBlockWrapper>
    </li>
    </ul>
    <CodeBlockWrapper v-bind="{maxHeight:'200px'}" title="filename.ts" :ranges='["1,2","3"]'><pre class="shiki nord slidev-code" style="background-color:#2e3440ff;color:#d8dee9ff"><code class="language-text"><span class="line"><span>This is code block with:</span></span>
    <span class="line"><span>- ::slot:: markers</span></span>
    <span class="line"><span>- &lbrace;&lbrace;$math$}}</span></span>
    <span class="line"><span>- &#x3C;&#x3C;&#x3C; snippets</span></span>
    <span class="line"><span>Should not transform</span></span></code></pre>
    </CodeBlockWrapper>
    <p>text1</p>

    </template>

    <template v-slot:bottom="slotProps">
    <p>text2</p>
    <CodeBlockWrapper  title="" :ranges='[]'><pre class="shiki nord slidev-code" style="background-color:#2e3440ff;color:#d8dee9ff"><code class="language-mermaid"><span class="line"><span style="color:#D8DEE9FF">graph TD</span></span>
    <span class="line"><span style="color:#D8DEE9FF">  A --> B</span></span></code></pre>
    </CodeBlockWrapper>
    <ol>
    <li>foo<CodeBlockWrapper  title="" :ranges='["1"]'><pre class="shiki nord slidev-code" style="background-color:#2e3440ff;color:#d8dee9ff"><code class="language-ts"><span class="line"><span style="color:#D8DEE9">b</span><span style="color:#81A1C1"> =</span><span style="color:#B48EAD"> 2</span></span></code></pre>
    </CodeBlockWrapper>
    </li>
    </ol>

    </template>
    "
  `)
})
