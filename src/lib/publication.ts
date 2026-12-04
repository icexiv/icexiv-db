import { siteUrl } from './urls';

// Both the Astro layout and the complete Notist book pages carry the same
// publication marks. All values in these snippets are fixed by the build.
export const tracker = __DOMESTIC__
  ? `<script defer src="${siteUrl('_analytics/tracker.js')}" referrerpolicy="no-referrer"></script>`
  : '';

export const registration = __DOMESTIC__
  ? `<p><a href="https://beian.miit.gov.cn/">京ICP备2026077264号-1</a> ·
    <a href="https://beian.mps.gov.cn/#/query/webSearch?code=11010502064164"><img src="${siteUrl('police-beian.png')}" width="16" height="16" alt=""/> 京公网安备11010502064164号</a></p>`
  : '';
