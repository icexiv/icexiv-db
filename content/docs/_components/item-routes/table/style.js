export default `
  :host { display: block; min-width: 0; color: var(--ink, CanvasText); font: inherit; }
  *, *::before, *::after { box-sizing: border-box; }
  [hidden] { display: none !important; }
  .summary { display: flex; flex-wrap: wrap; gap: .75rem 2rem; margin: 0 0 .6rem; }
  .summary dt, .source { color: var(--dim, GrayText); font-size: .875rem; }
  .summary dd { margin: .1rem 0 0; font-size: 1.05rem; font-weight: 650; }
  .summary dd, .id, .count, .pages { font-variant-numeric: tabular-nums; }
  .source { margin: 0 0 1.15rem; overflow-wrap: anywhere; }
  .filters, .pagination, .pages { display: flex; align-items: end; flex-wrap: wrap; gap: .5rem .8rem; }
  .filters { padding-block: .8rem; border-top: 1px solid var(--line, GrayText); }
  label { display: grid; gap: .2rem; font-size: .875rem; }
  .search { flex: 1 1 12rem; }
  button, input, select { font: inherit; color: inherit; }
  input, select, button:not(.item) {
    min-height: 2.15rem; padding: .2rem .55rem;
    border: 1px solid var(--dim, GrayText); border-radius: .25rem; background: var(--paper, Canvas);
  }
  input, select { min-width: 0; }
  button:not(:disabled), summary { cursor: pointer; }
  button:not(.item):disabled { opacity: .45; }
  :focus-visible { outline: 2px solid var(--accent, LinkText); outline-offset: 2px; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: .92rem; }
  th, td { text-align: left; vertical-align: top; padding: .55rem .45rem; border-bottom: 1px solid var(--line, GrayText); overflow-wrap: anywhere; }
  th { font-weight: 600; color: var(--dim, GrayText); border-top: 1px solid var(--line, GrayText); }
  th:first-child, td:first-child { padding-left: 0; }
  th:last-child, td:last-child { padding-right: 0; }
  .id-col { width: 4.4rem; }
  .name-col { width: 25%; }
  .verdict-col { width: 17%; }
  .id, .muted, td small { color: var(--dim, GrayText); }
  td small { display: block; font-variant-numeric: tabular-nums; }
  .item { display: inline-flex; align-items: baseline; gap: .35em; text-align: left; border: 0; background: none; padding: 0; color: var(--accent, LinkText); }
  .item::before { content: '▸'; font-size: .8em; }
  .item[aria-expanded="true"]::before { content: '▾'; }
  .item:hover { text-decoration: underline; }
  .mismatch { display: block; font-size: .8rem; font-weight: 600; }
  .detail td { padding: .7rem; background: var(--selected, Canvas); }
  .detail h4 { margin: .15rem 0 .25rem; font-size: .82rem; }
  .detail pre { margin: 0 0 .65rem; font: .82rem/1.5 var(--font-code, ui-monospace), monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
  .detail pre:last-child, .detail p:last-child { margin-bottom: 0; }
  .detail p { margin: .1rem 0 .55rem; }
  .pagination { justify-content: space-between; align-items: center; padding: .7rem 0; font-size: .87rem; }
  .pages, .pages label { display: inline-flex; flex-direction: row; align-items: center; gap: .35rem; }
  .pages input { width: 4.5rem; }
  .empty { padding: 1.1rem 0; text-align: center; color: var(--dim, GrayText); }
  .notice { margin: .65rem 0; }
  @media (max-width: 36rem) {
    .summary { column-gap: 1rem; } .name-col { width: 24%; } .verdict-col { width: 19%; }
    .id-col { width: 3rem; } th, td { padding-inline: .25rem; } table { font-size: .85rem; }
    .pagination { align-items: start; flex-direction: column; }
  }
`;
