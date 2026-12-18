import { FIELDS, MODEL } from "./types";
import { formats, fieldName, type CardKind } from "./kinds";

const subject = '<span class="af-topic">{{学科}}</span>';
const search = `{{#搜索链接}}<a class="af-search" href="{{搜索链接}}" aria-label="搜索公式" title="搜索公式">
  <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true">
    <circle cx="10.5" cy="10.5" r="6.6"></circle><path d="m15.5 15.5 5 5"></path>
  </svg>
</a>{{/搜索链接}}`;

export const front = `<main class="af af-front" lang="zh-CN">
  <header>${subject}${search}</header>
  <div class="af-prompt"><h1>{{展示名}}</h1></div>
</main>`;

export const back = `<main class="af af-back" lang="zh-CN">
  <header>${subject}${search}</header>
  <h2>{{展示名}}</h2>
  <div class="af-equation">{{公式}}</div>
  {{#推导}}<section><h3>推导</h3><div class="af-text">{{推导}}</div></section>{{/推导}}
  {{#笔记}}<section class="af-note"><h3>笔记</h3><div class="af-text">{{笔记}}</div></section>{{/笔记}}
</main>`;

export const css = `.card {
  --af-bg: #f7f9fb; --af-fg: #192732; --af-sub: #3a4f5c;
  --af-line: #dde5e9; --af-accent: #006f68; --af-tint: #e1f1ed;
  --af-plate: #fff; --af-edge: #d6e7e5; --af-blue: #145ca6;
  --af-code: #f0f3f7; --af-mark: #ffeb9e;
  background-color: var(--af-bg); color: var(--af-fg);
  font: 18px/1.75 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  margin: 0; padding: 0; text-align: left;
  -webkit-text-size-adjust: 100%;
}
.card.nightMode, .nightMode .card, .card.night_mode, .night_mode .card {
  --af-bg: #15191f; --af-fg: #edf3f6; --af-sub: #c2cdd7;
  --af-line: #303941; --af-accent: #8cddd0; --af-tint: #203b3b;
  --af-plate: #1d262e; --af-edge: #30464a; --af-blue: #8ac3ff;
  --af-code: #232b36; --af-mark: #634e15;
  background-color: var(--af-bg); color: var(--af-fg);
}
.af { box-sizing: border-box; max-width: 760px; margin: 0 auto; padding: 20px 30px 40px;
  overflow-wrap: anywhere; text-align: left; }
.af header { display:flex; align-items:center; justify-content:space-between; min-height:44px; }
.af-topic { display:inline-block; border-radius: 7px; padding: 4px 11px; background:var(--af-tint);
  color:var(--af-accent); font-size: .79em; font-weight:600; line-height:1.5; letter-spacing:.04em; }
.af a { color:var(--af-accent); text-underline-offset: .2em; }
.af a.af-search { width:46px; height:46px; display:flex; justify-content:center; align-items:center;
  box-sizing:border-box; border:1px solid var(--af-line); border-radius:50%; color:var(--af-sub);
  touch-action:manipulation; flex: 0 0 46px; margin-left:12px; }
.af-search:active, .af-search:focus-visible { background:var(--af-tint); outline:2px solid var(--af-accent); }
.af-prompt { min-height: 240px; min-height: clamp(210px, 65vh, 660px); display: flex;
  flex-direction: column; align-items:center; justify-content:center; }
.af h1, .af h2 { color:var(--af-fg); font-weight:650; line-height:1.45; text-align:center;
  max-width:100%; margin:0; letter-spacing:.02em; }
.af h1 { font-size: 2em; font-size:clamp(1.72em, 5.4vw, 2.55em); }
.af h1:after { content:""; display:block; height:3px; width:32px; border-radius:3px;
  background:var(--af-accent); margin: .62em auto 0; }
.af h2 { font-size:1.18em; margin: .42em 0 1em; }
.af-equation { font-size:1.23em; color:var(--af-fg); text-align:center; padding:1.14em .84em;
  border:1px solid var(--af-edge); border-radius:16px; background:var(--af-plate); overflow-x:auto; }
.af section { margin:1.35em 0 0; }
.af section + section { border-top:1px solid var(--af-line); padding-top:1.14em; }
.af h3 { margin:0 0 .35em; color:var(--af-blue); font-weight:650; font-size:1.06em; letter-spacing:.035em; }
.af-text { color:var(--af-sub); }
.af p, .af pre, .af blockquote { margin:.65em 0; }
.af :is(ul,ol) { margin:.35em 0; padding-left:1.4em; text-align:left; }
.af li > :is(ul,ol) { margin:0; padding-left:1.2em; }
.af li > ul { list-style-type:circle; }
.af li li > ul { list-style-type:square; }
.af ol[start], .af ol:has(>li[value],>li:nth-child(10)) { padding-left:1.8em; }
.af ol:has(>li:nth-child(100)) { padding-left:2.2em; }
.af :is(p,blockquote,pre,.af-callout):has(+ :is(ul,ol)) { margin-bottom:.35em; }
.af :is(ul,ol) + :is(p,blockquote,pre,.af-callout) { margin-top:.35em; }
/* Only compact a single Markdown separator, including HTML already stored by 1.1.0. */
.af :is(ul,ol)[style*="margin-top:1.75em;"],
.af :is(ul,ol) + [style*="margin-top:1.75em;"] { margin-top:.65em !important; }
.af :is(ul,ol) + .af-blank[style="height:1.75em"] { height:.65em !important; }
.af li[style*="padding-top:1.75em;"] { padding-top:.35em !important; }
.af li::marker { color:var(--af-blue); font-variant-numeric:tabular-nums; }
.af blockquote { border-left:3px solid var(--af-edge); padding-left:1em; }
.af :is(.af-text,.af-equation,li,blockquote)>:first-child { margin-top:0; }
.af :is(.af-text,.af-equation,li,blockquote)>:last-child { margin-bottom:0; }
.af details { margin:0; }
.af summary { cursor:pointer; color:var(--af-sub); font-size:.92em; padding:.55em 0;
  -webkit-tap-highlight-color:transparent; touch-action:manipulation; }
.af summary:active { color:var(--af-accent); }
.af pre, .af-display, .af mjx-container[display="true"], .af table { display:block; max-width:100%; overflow-x:auto; }
.af code, .af kbd { font-family:"SFMono-Regular",Consolas,monospace; font-size:.87em;
  background:var(--af-code); color:var(--af-fg); border-radius:5px; padding:.12em .32em; white-space:pre-wrap; }
.af pre { background:var(--af-code); border:1px solid var(--af-line); border-radius:10px;
  padding:.7em .9em; text-align:left; box-sizing:border-box; tab-size:4; line-height:1.55; }
.af pre code { background:none; padding:0; white-space:pre; overflow-wrap:normal; }
.af pre { --af-keyword:#8531a1; --af-string:#056b46; --af-number:#a64a0b;
  --af-comment:#576c78; --af-symbol:#185eab; --af-type:#96425b; }
.nightMode .af pre, .night_mode .af pre { --af-keyword:#d3a6ff; --af-string:#93ddb2;
  --af-number:#ffc184; --af-comment:#a1b1bf; --af-symbol:#8fc6ff; --af-type:#ffa4b8; }
.af pre :is(.hljs-keyword,.hljs-selector-tag,.hljs-meta,.hljs-operator) { color:var(--af-keyword); }
.af pre :is(.hljs-string,.hljs-regexp,.hljs-addition,.hljs-template-variable) { color:var(--af-string); }
.af pre :is(.hljs-number,.hljs-literal,.hljs-symbol,.hljs-bullet) { color:var(--af-number); }
.af pre :is(.hljs-comment,.hljs-quote,.hljs-doctag) { color:var(--af-comment); }
.af pre :is(.hljs-title,.hljs-built_in,.hljs-name,.hljs-section,.hljs-selector-id) { color:var(--af-symbol); }
.af pre :is(.hljs-type,.hljs-attr,.hljs-attribute,.hljs-property,.hljs-deletion,
  .hljs-variable,.hljs-selector-class,.hljs-tag) { color:var(--af-type); }
.af mark { background:var(--af-mark); color:var(--af-fg); border-radius:3px; padding:0 .08em; }
.af s { text-decoration-thickness:.09em; }
.af .af-callout { text-align:left; border-radius:10px; padding:.55em .85em; margin:.6em 0; }
.af .af-callout-title { color:var(--af-fg); font-size:.97em; font-weight:650; padding:.08em 0; }
.af .af-callout-body:not(:empty) { margin-top:.28em; }
.af details.af-callout { padding-block:0; }
.af details.af-callout > summary { box-sizing:border-box; padding:.58em 0; min-height:44px; }
.af details.af-callout > .af-callout-body:not(:empty) { margin-top:0; padding-bottom:.6em; }
.af details.af-callout > summary:focus-visible { outline:2px solid var(--af-blue); outline-offset:2px; }
.af .af-callout-body > :first-child { margin-top:0; }
.af .af-callout-body > :last-child { margin-bottom:0; }
.af .af-task { font-family:system-ui,sans-serif; color:var(--af-blue); }
.af .af-blank + * { margin-top:0; }
.af :has(+ .af-blank) { margin-bottom:0; }
.af table { border-collapse:collapse; text-align:left; }
.af th { background:var(--af-code); }
.af .af-equation > p, .af .af-equation > .af-display { text-align:center; }
.af-display { margin:.45em 0; padding: .12em 0; }
.af mjx-container[display="true"] { margin:0 !important; padding: .12em 0; }
.af mjx-container:not([display="true"]) { display:inline-block; max-width:100%;
  overflow-x:auto; vertical-align:middle; padding:.16em 0; }
.af td,.af th { padding:.2em .5em; border:1px solid var(--af-line); }
.af img { display:block; width:auto; max-width:100% !important;
  max-width:min(100%,var(--af-image-limit,100%)) !important; height:auto !important; max-height:none !important;
  object-fit:contain; margin:.8em auto; border-radius:8px; }
.af br:has(+ img), .af img + br { display:none; }
@media (max-width:520px) {
  .card { font-size:17px; }
  .af { padding:12px 16px 26px; }
  .af-equation { font-size:1.11em; padding:1em .58em; border-radius:13px; }
  .af h2 { margin-top:.25em; }
}
@media (max-height:430px) {
  .af {padding-top:8px;}
  .af-prompt {min-height:46vh;}
}`;

export const modelParams = {
  modelName: MODEL,
  inOrderFields: [...FIELDS],
  css,
  isCloze: false,
  cardTemplates: [{ Name: "公式", Front: front, Back: back }],
};

// Dedicated field names keep the Anki editor and the card in sync without
// rewriting any existing formula template or adding client-side scripts.
export function modelFor(kind: CardKind) {
  if (kind === "formula") return modelParams;
  const { name, model, primary, secondary } = formats[kind];
  const header = search.replaceAll("搜索公式", "搜索标题");
  const question = front.replace(search, header);
  const section = (field: string, cls: string) =>
    `{{#${field}}}<section class="${cls}"><h3>${field}</h3><div class="af-text">{{${field}}}</div></section>{{/${field}}}`;
  const answer = `<main class="af af-back af-${kind}" lang="zh-CN">
  <header>${subject}${header}</header>
  <h2>{{展示名}}</h2>
  ${section(primary, "af-primary")}
  ${section(secondary, "af-secondary")}
  ${section("笔记", "af-note")}
</main>`;
  return {
    modelName: model,
    inOrderFields: FIELDS.map((field) => fieldName(kind, field)),
    isCloze: false,
    css:
      css +
      `
.af .af-primary { margin-top:0; text-align:left; border:1px solid var(--af-edge);
  border-radius:14px; background:var(--af-plate); padding:.8em 1em; }
.af .af-primary .af-text { color:var(--af-fg); }
.af .af-primary + section { border:0; padding:0; margin-top:1.1em; }
.af h1 code, .af h2 code { background:none; color:inherit; padding:0; }
.af-code .af-secondary .af-text > pre:first-child { margin-top:.35em; }
.af :is(.af-primary,.af-secondary) pre { max-width:100%; overflow-x:auto; }
.af-code .af-primary p > code:only-child { overflow-wrap:anywhere; }`,
    cardTemplates: [{ Name: name, Front: question, Back: answer }],
  };
}
