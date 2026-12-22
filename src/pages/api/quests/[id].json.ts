import type { APIRoute } from 'astro';
import { questDetail, type QuestItemEntry } from '../../../lib/data';
import { iconUrl, media } from '../../../lib/media';
import { detailUrl, seriesUrl } from '../../../lib/urls';

function serializeItem(entry: QuestItemEntry) {
  return {
    id: entry.id,
    name: entry.name,
    icon: iconUrl(entry.icon),
    href: entry.id ? detailUrl('items', entry.id) : '',
    qtyLabel: entry.qtyLabel,
    roleLabel: entry.roleLabel,
    tags: entry.tags,
  };
}

export const GET: APIRoute = ({ params }) => {
  const rawId = params.id ?? '';
  if (!/^\d+$/.test(rawId)) {
    return new Response(JSON.stringify({ error: 'Invalid quest id' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }
  const q = questDetail(Number(rawId));
  if (!q) {
    return new Response(JSON.stringify({ error: 'Quest not found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  const payload = {
    id: Number(q.id),
    name: q.name,
    level: Number(q.level),
    questIcon: q.questIcon,
    genreName: q.genreName,
    categoryName: q.categoryName,
    expansion: q.expansion,
    placeName: q.placeName,
    issuerId: q.issuerId,
    issuerName: q.issuerName,
    issuerHref: q.issuerId > 0 ? detailUrl('npcs', q.issuerId) : '',
    targetId: q.targetId,
    targetName: q.targetName,
    targetHref: q.targetId > 0 ? detailUrl('npcs', q.targetId) : '',
    repeatable: q.repeatable,
    bannerUrl: media.icons && q.icon !== '0' ? iconUrl(q.icon) : '',
    redoChapter: q.redoChapter,
    festivalName: q.festivalName,
    href: detailUrl('quests', q.id),
    series: {
      ...q.series,
      href: q.series.total > 1 ? seriesUrl(q.series.slug) : '',
    },
    prevJoin: q.prevJoin,
    summary: q.summary,
    steps: q.steps,
    todos: q.todos,
    duties: q.duties,
    soloBattles: q.soloBattles,
    dialogues: q.dialogues,
    requirements: q.requirements,
    unlocks: {
      ...q.unlocks,
      ...(q.unlocks.emoteRef
        ? {
            emoteRef: {
              id: q.unlocks.emoteRef.id,
              name: q.unlocks.emoteRef.name,
              icon: iconUrl(q.unlocks.emoteRef.icon),
              href: detailUrl('emotes', q.unlocks.emoteRef.id),
            },
          }
        : {}),
    },
    rewards: {
      gil: q.rewards.gil,
      exp: q.rewards.exp,
      expValue: q.rewards.expValue,
      expMaxValue: q.rewards.expMaxValue,
      currencies: q.rewards.currencies.map(serializeItem),
      fixed: q.rewards.fixed.map(serializeItem),
      optional: q.rewards.optional.map(serializeItem),
      classJob: q.rewards.classJob.map(serializeItem),
      beastRank: q.rewards.beastRank.map(serializeItem),
      catalyst: q.rewards.catalyst.map(serializeItem),
    },
    turnIns: q.turnIns.map(serializeItem),
  };

  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=86400',
    },
  });
};
