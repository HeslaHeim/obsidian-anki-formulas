import { FIELDS, MODEL } from "./types";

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
  <header>${subject}</header>
  <h2>{{展示名}}</h2>
  <div class="af-equation">{{公式}}</div>
  {{#推导}}<section><h3>推导</h3><div class="af-text">{{推导}}</div></section>{{/推导}}
  {{#笔记}}<section class="af-note"><h3>笔记</h3><div class="af-text">{{笔记}}</div></section>{{/笔记}}
</main>`;

export const css = `.card {
  --af-bg: #f7f9fb; --af-fg: #192732; --af-sub: #3a4f5c;
  --af-line: #dde5e9; --af-accent: #006f68; --af-tint: #e1f1ed;
  --af-plate: #fff; --af-edge: #d6e7e5;
  background-color: var(--af-bg); color: var(--af-fg);
  font: 18px/1.75 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  margin: 0; padding: 0; text-align: left;
  -webkit-text-size-adjust: 100%;
}
.card.nightMode, .nightMode .card, .card.night_mode, .night_mode .card {
  --af-bg: #15191f; --af-fg: #edf3f6; --af-sub: #c2cdd7;
  --af-line: #303941; --af-accent: #8cddd0; --af-tint: #203b3b;
  --af-plate: #1d262e; --af-edge: #30464a;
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
.af h3 { margin:0 0 .42em; color:var(--af-accent); font-weight:600; font-size:.87em; letter-spacing:.08em; }
.af-text { color:var(--af-sub); }
.af p, .af ul, .af ol, .af pre, .af blockquote { margin:.65em 0; }
.af ul, .af ol { padding-left:1.45em; }
.af blockquote { border-left:3px solid var(--af-edge); padding-left:1em; }
.af :is(.af-text,.af-equation,li,blockquote)>:first-child { margin-top:0; }
.af :is(.af-text,.af-equation,li,blockquote)>:last-child { margin-bottom:0; }
.af details { margin:0; }
.af summary { cursor:pointer; color:var(--af-sub); font-size:.92em; padding:.55em 0;
  -webkit-tap-highlight-color:transparent; touch-action:manipulation; }
.af summary:active { color:var(--af-accent); }
.af pre, .af-display, .af mjx-container[display="true"], .af table { display:block; max-width:100%; overflow-x:auto; }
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
