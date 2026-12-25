// Site-wide unified lookup (Ctrl+K): searches Items, Quests, Leves, Duties, NPCs, and Emotes from any page.
import {iconUrl} from './assets.js';
import {onPageMount} from './page-lifecycle.js';
import {cleanQuestName, createQuestIcon, questDetailHref, resolveQuestIcon} from './quest-ui.js';

const DUTY_COLOR = {
  2: '#2563eb',
  4: '#c2410c',
  5: '#7c3aed',
  21: '#b45309',
  28: '#be123c',
};

const indexCache = new Map();

async function fetchJson(url) {
  if (!url) return null;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

function mountLookup(signal) {
  const form = document.querySelector('#item-lookup');
  if (!form) return;
  const input = form.elements.q;
  const popup = document.querySelector('#lookup-results');
  const assets = new URL(form.dataset.assets || './', location.href);
  const itemsUrl = new URL(form.dataset.itemsUrl || 'items/index.html', location.href);
  const questsUrl = new URL(form.dataset.questsUrl || 'quests/index.html', location.href);
  const levesUrl = new URL(form.dataset.levesUrl || 'leves/index.html', location.href);
  const npcsUrl = new URL(form.dataset.npcsUrl || 'npcs/index.html', location.href);
  const emotesUrl = new URL(form.dataset.emotesUrl || 'emotes/index.html', location.href);
  const itemsIndexUrl = form.dataset.itemsIndex ? new URL(form.dataset.itemsIndex, location.href) : null;
  const questsIndexUrl = form.dataset.questsIndex ? new URL(form.dataset.questsIndex, location.href) : null;
  const questsGraphUrl = form.dataset.questsGraph ? new URL(form.dataset.questsGraph, location.href) : null;
  const levesIndexUrl = form.dataset.levesIndex ? new URL(form.dataset.levesIndex, location.href) : null;
  const npcsIndexUrl = form.dataset.npcsIndex ? new URL(form.dataset.npcsIndex, location.href) : null;
  const emotesIndexUrl = form.dataset.emotesIndex ? new URL(form.dataset.emotesIndex, location.href) : null;
  const preferQuest = form.dataset.section === 'quests';
  const preferLeve = form.dataset.section === 'leves';
  const preferNpc = form.dataset.section === 'npcs';
  const preferEmote = form.dataset.section === 'emotes';

  const cacheKey = [itemsIndexUrl?.href, questsIndexUrl?.href, questsGraphUrl?.href, levesIndexUrl?.href, npcsIndexUrl?.href, emotesIndexUrl?.href].join('|');
  let revision = 0;
  let lastTotals = { items: 0, quests: 0, leves: 0, duties: 0, npcs: 0, emotes: 0 };

  function loadAll() {
    let pending = indexCache.get(cacheKey);
    if (!pending) {
      pending = Promise.all([
        itemsIndexUrl ? Promise.all([fetchJson(itemsIndexUrl), fetchJson(new URL('filters.json', itemsIndexUrl))]) : [null, null],
        questsIndexUrl ? Promise.all([fetchJson(questsIndexUrl), fetchJson(new URL('filters.json', questsIndexUrl))]) : [null, null],
        questsGraphUrl ? fetchJson(questsGraphUrl).catch(() => null) : null,
        levesIndexUrl ? Promise.all([fetchJson(levesIndexUrl), fetchJson(new URL('filters.json', levesIndexUrl))]).catch(() => [null, null]) : [null, null],
        npcsIndexUrl ? Promise.all([fetchJson(npcsIndexUrl), fetchJson(new URL('filters.json', npcsIndexUrl))]).catch(() => [null, null]) : [null, null],
        emotesIndexUrl ? Promise.all([fetchJson(emotesIndexUrl), fetchJson(new URL('filters.json', emotesIndexUrl))]).catch(() => [null, null]) : [null, null],
      ]).then(([[itemRows, itemFilters], [questRows, questFilters], questGraph, [leveRows, leveFilters], [npcRows, npcFilters], [emoteRows, emoteFilters]]) => ({
        items: itemRows || [],
        itemCategories: itemFilters?.categories || {},
        quests: questRows || [],
        questCategories: questFilters?.categories || {},
        leves: leveRows || [],
        leveTypes: leveFilters?.assignmentTypes || {},
        levePlaces: leveFilters?.places || {},
        npcs: npcRows || [],
        npcPlaces: npcFilters?.places || {},
        emotes: emoteRows || [],
        emoteCategories: emoteFilters?.categories || { '1': '通常', '2': '特别', '3': '表情' },
        duties: (questGraph?.duties || []).map(d => ({
          id: Number(d[0]),
          name: String(d[1] || ''),
          typeName: String(d[2] || '副本'),
          contentType: Number(d[3] || 0),
          levelReq: Number(d[4] || 0),
          members: Array.isArray(d[11]) ? d[11] : [],
        })),
      })).catch(error => {
        indexCache.delete(cacheKey);
        throw error;
      });
      indexCache.set(cacheKey, pending);
    }
    return pending;
  }

  function close() {
    revision++;
    popup.hidden = true;
  }

  function rankOf(text, idStr, query) {
    if (text === query || idStr === query) return 0;
    if (text.startsWith(query) || idStr.startsWith(query)) return 1;
    return 2;
  }

  async function suggest() {
    const rawQuery = input.value.trim();
    const query = rawQuery.toLowerCase();
    const token = ++revision;
    if (!query) { close(); return; }
    try {
      const data = await loadAll();
      if (signal.aborted || revision !== token) return;

      // 1. Items (Gear + Other Items)
      const gearHits = [];
      const otherItemHits = [];
      let gearTotal = 0;
      let otherItemTotal = 0;
      for (const [id, name, category, icon] of data.items) {
        const text = name.toLowerCase();
        const idStr = String(id);
        if (!text.includes(query) && !idStr.includes(query)) continue;
        const [kind, family] = data.itemCategories[category] || ['其他', ''];
        const isGear = family.startsWith('装备');
        if (isGear) gearTotal++;
        else otherItemTotal++;
        const rank = rankOf(text, idStr, query);
        const list = isGear ? gearHits : otherItemHits;
        if (list.length === 4 && list[3].rank <= rank) continue;
        list.push({ id, name, kind, icon, rank });
        list.sort((a, b) => a.rank - b.rank || a.name.length - b.name.length);
        if (list.length > 4) list.pop();
      }

      // 2. Duties
      const dutyHits = [];
      for (const d of data.duties) {
        const text = d.name.toLowerCase();
        const idStr = String(d.id);
        const memberHit = d.members.some(m => m.toLowerCase().includes(query));
        if (!text.includes(query) && !idStr.includes(query) && !memberHit) continue;
        const rank = text.includes(query) || idStr.includes(query) ? rankOf(text, idStr, query) : 2;
        dutyHits.push({ ...d, rank });
      }
      dutyHits.sort((a, b) => a.rank - b.rank || a.levelReq - b.levelReq || a.name.localeCompare(b.name, 'zh-CN'));

      // 3. Quests
      const questHits = [];
      for (const row of data.quests) {
        const [id, rawName] = row;
        const name = cleanQuestName(rawName);
        const text = name.toLowerCase();
        const idStr = String(id);
        if (!text.includes(query) && !idStr.includes(query)) continue;
        const rank = rankOf(text, idStr, query);
        questHits.push({
          id,
          name,
          rank,
          level: row[5],
          questIcon: row[13] || resolveQuestIcon(row[9], 0),
          kind: data.questCategories[String(row[3])]?.[0] || '未分类',
        });
      }
      questHits.sort((a, b) => a.rank - b.rank || a.level - b.level || a.name.localeCompare(b.name, 'zh-CN'));

      // 3b. Leves (name, turn-in item name, client name, ID)
      const leveHits = [];
      let leveTotal = 0;
      for (const row of data.leves) {
        const [id, name, level, , assignType, , issuedPlaceId, , , , , clientName, turnInName, turnInQty] = row;
        const nameLow = (name || '').toLowerCase();
        const turnInLow = (turnInName || '').toLowerCase();
        const clientLow = (clientName || '').toLowerCase();
        const idStr = String(id);
        const nameMatch = nameLow.includes(query) || idStr.includes(query);
        const auxMatch = turnInLow.includes(query) || clientLow.includes(query);
        if (!nameMatch && !auxMatch) continue;
        leveTotal++;
        const rank = nameMatch ? rankOf(nameLow, idStr, query) : 2;
        if (leveHits.length === 5 && leveHits[4].rank < rank) continue;
        const typeName = data.leveTypes[String(assignType)]?.name || '理符';
        const placeName = issuedPlaceId ? (data.levePlaces[String(issuedPlaceId)] || '') : '';
        leveHits.push({ id, name, level, typeName, placeName, turnInName, turnInQty, rank });
        leveHits.sort((a, b) => a.rank - b.rank || a.level - b.level || a.id - b.id);
        if (leveHits.length > 5) leveHits.pop();
      }

      // 4. NPCs
      const npcHits = [];
      let npcTotal = 0;
      for (const row of data.npcs) {
        const [id, name, title, flags, , placeId] = row;
        const text = name.toLowerCase();
        const titleLow = (title || '').toLowerCase();
        const idStr = String(id);
        if (!text.includes(query) && !titleLow.includes(query) && !idStr.includes(query)) continue;
        npcTotal++;
        const rank = (text.includes(query) || idStr.includes(query)) ? rankOf(text, idStr, query) : 2;
        const richness = (flags & 2 ? 4 : 0) + (flags & 4 ? 3 : 0) + (flags & 8 ? 2 : 0) + (flags & 16 ? 2 : 0) + (flags & 1 ? 1 : 0);
        const place = placeId ? (data.npcPlaces[String(placeId)] || '') : '';
        if (npcHits.length === 5 && (npcHits[4].rank < rank || (npcHits[4].rank === rank && npcHits[4].richness >= richness))) continue;
        npcHits.push({ id, name, title, place, flags, rank, richness });
        npcHits.sort((a, b) => a.rank - b.rank || b.richness - a.richness || a.id - b.id);
        if (npcHits.length > 5) npcHits.pop();
      }

      // 5. Emotes (name, ID, /zh, /zhShort, /en, /enShort)
      const isSlashQuery = query.startsWith('/');
      const bareQuery = isSlashQuery ? query.slice(1) : query;
      const emoteHits = [];
      let emoteTotal = 0;
      const emoteLimit = isSlashQuery ? 8 : 5;
      for (const row of data.emotes) {
        const [id, name, cat, icon, cmdZh, cmdZhShort, cmdEn, cmdEnShort] = row;
        const nameLow = name.toLowerCase();
        const idStr = String(id);
        const cmds = [cmdZh, cmdZhShort, cmdEn, cmdEnShort].filter(Boolean).map(c => c.toLowerCase());
        let rank = 9;
        let matchedCmd = '';

        if (!isSlashQuery) {
          if (nameLow === query || idStr === query) rank = 0;
          else if (nameLow.startsWith(query) || idStr.startsWith(query)) rank = 1;
          else if (nameLow.includes(query) || idStr.includes(query)) rank = 2;
        }
        for (const c of cmds) {
          const bare = c.startsWith('/') ? c.slice(1) : c;
          let cmdRank = 9;
          if (c === query || (bareQuery && bare === bareQuery)) cmdRank = 0;
          else if (c.startsWith(query) || (bareQuery && bare.startsWith(bareQuery))) cmdRank = 1;
          else if (c.includes(query) || (bareQuery && bare.includes(bareQuery))) cmdRank = 2;
          if (cmdRank < rank) {
            rank = cmdRank;
            matchedCmd = c;
          }
        }
        if (rank >= 9) continue;
        emoteTotal++;
        const categoryName = data.emoteCategories[String(cat)] || '情感动作';
        const cmdHint = matchedCmd && matchedCmd !== (cmdZh || '').toLowerCase()
          ? matchedCmd
          : (cmdZh || cmdEn || '');
        if (emoteHits.length === emoteLimit && emoteHits[emoteLimit - 1].rank < rank) continue;
        emoteHits.push({ id, name, icon, categoryName, cmdZh: cmdZh || '', cmdEn: cmdEn || '', cmdHint, rank });
        emoteHits.sort((a, b) => a.rank - b.rank || a.name.length - b.name.length || a.id - b.id);
        if (emoteHits.length > emoteLimit) emoteHits.pop();
      }

      const itemTotal = gearTotal + otherItemTotal;
      lastTotals = { items: itemTotal, quests: questHits.length, leves: leveTotal, duties: dutyHits.length, npcs: npcTotal, emotes: emoteTotal };

      // Build ordered sections: prefer slash-triggered emotes or current section unless another has an exact match.
      const sections = [
        {
          key: 'gear',
          title: `装备 · ${gearTotal}`,
          entries: gearHits,
          bestRank: gearHits[0]?.rank ?? 9,
          priority: preferQuest || preferLeve || preferNpc || preferEmote ? 2 : 0,
          render(entry) {
            const link = document.createElement('a');
            link.href = new URL(`items/${entry.id}.html`, assets).href;
            const image = document.createElement('img');
            image.src = iconUrl(entry.icon, assets);
            image.alt = '';
            const label = document.createElement('span');
            label.textContent = entry.name;
            const meta = document.createElement('small');
            meta.textContent = entry.kind;
            link.append(image, label, meta);
            return link;
          },
        },
        {
          key: 'items',
          title: `其他物品 · ${otherItemTotal}`,
          entries: otherItemHits,
          bestRank: otherItemHits[0]?.rank ?? 9,
          priority: preferQuest || preferLeve || preferNpc || preferEmote ? 3 : 1,
          render(entry) {
            const link = document.createElement('a');
            link.href = new URL(`items/${entry.id}.html`, assets).href;
            const image = document.createElement('img');
            image.src = iconUrl(entry.icon, assets);
            image.alt = '';
            const label = document.createElement('span');
            label.textContent = entry.name;
            const meta = document.createElement('small');
            meta.textContent = entry.kind;
            link.append(image, label, meta);
            return link;
          },
        },
        {
          key: 'duties',
          title: `副本 · ${dutyHits.length}`,
          entries: dutyHits.slice(0, 4),
          bestRank: dutyHits[0]?.rank ?? 9,
          priority: preferQuest ? 1 : 2,
          render(entry) {
            const link = document.createElement('a');
            const url = new URL(questsUrl);
            url.searchParams.set('duty', String(entry.id));
            link.href = url.href;
            const mark = document.createElement('span');
            mark.className = 'lookup-duty-mark';
            mark.style.setProperty('--duty-color', DUTY_COLOR[entry.contentType] || '#0f766e');
            const label = document.createElement('span');
            label.textContent = entry.name;
            const meta = document.createElement('small');
            meta.textContent = entry.levelReq ? `${entry.typeName} · Lv.${entry.levelReq}` : entry.typeName;
            link.append(mark, label, meta);
            return link;
          },
        },
        {
          key: 'quests',
          title: `任务 · ${questHits.length}`,
          entries: questHits.slice(0, 5),
          bestRank: questHits[0]?.rank ?? 9,
          priority: preferQuest ? 0 : 3,
          render(entry) {
            const link = document.createElement('a');
            link.href = questDetailHref(entry.id, assets);
            const icon = createQuestIcon(entry.questIcon, { size: 22, className: 'lookup-quest-icon', showTitle: false, assetRoot: assets });
            const label = document.createElement('span');
            label.textContent = entry.name;
            const meta = document.createElement('small');
            meta.textContent = `${entry.kind} · Lv.${entry.level}`;
            link.append(icon, label, meta);
            return link;
          },
        },
        {
          key: 'leves',
          title: `理符 · ${leveTotal}`,
          entries: leveHits,
          bestRank: leveHits[0]?.rank ?? 9,
          priority: preferLeve ? 0 : 3,
          render(entry) {
            const link = document.createElement('a');
            link.href = new URL(`leves/${entry.id}.html`, assets).href;
            const icon = createQuestIcon('leve', { size: 22, className: 'lookup-quest-icon', showTitle: false, assetRoot: assets });
            const label = document.createElement('span');
            label.textContent = entry.name;
            const meta = document.createElement('small');
            const parts = [`${entry.typeName} · Lv.${entry.level}`];
            if (entry.turnInName) parts.push(`${entry.turnInName}×${entry.turnInQty || 1}`);
            else if (entry.placeName) parts.push(entry.placeName);
            meta.textContent = parts.join(' · ');
            link.append(icon, label, meta);
            return link;
          },
        },
        {
          key: 'npcs',
          title: `NPC · ${npcTotal}`,
          entries: npcHits,
          bestRank: npcHits[0]?.rank ?? 9,
          priority: preferNpc ? 0 : 4,
          render(entry) {
            const link = document.createElement('a');
            link.href = new URL(`npcs/${entry.id}.html`, assets).href;
            const mark = document.createElement('span');
            mark.className = 'lookup-npc-mark';
            const label = document.createElement('span');
            label.textContent = entry.title ? `${entry.name} 《${entry.title}》` : entry.name;
            const meta = document.createElement('small');
            const tags = [];
            if (entry.place) tags.push(entry.place);
            if (entry.flags & 2) tags.push('商店');
            if (entry.flags & 4) tags.push('任务');
            if (entry.flags & 8) tags.push('幻卡');
            if (entry.flags & 16) tags.push('老主顾');
            if (entry.flags & 64) tags.push('理符');
            tags.push(`#${entry.id}`);
            meta.textContent = tags.join(' · ');
            link.append(mark, label, meta);
            return link;
          },
        },
        {
          key: 'emotes',
          title: `情感动作 · ${emoteTotal}`,
          entries: emoteHits,
          bestRank: emoteHits[0]?.rank ?? 9,
          priority: isSlashQuery ? -1 : (preferEmote ? 0 : 4),
          render(entry) {
            const link = document.createElement('a');
            link.href = new URL(`emotes/${entry.id}.html`, assets).href;
            const image = document.createElement('img');
            image.src = iconUrl(entry.icon, assets);
            image.alt = '';
            const label = document.createElement('span');
            label.textContent = entry.name;
            const meta = document.createElement('small');
            const cmdPart = entry.cmdHint || entry.cmdZh || entry.cmdEn;
            meta.textContent = cmdPart ? `${cmdPart} · ${entry.categoryName}` : entry.categoryName;
            link.append(image, label, meta);
            return link;
          },
        },
      ].filter(s => s.entries.length > 0);

      sections.sort((a, b) => {
        if (isSlashQuery) {
          if (a.key === 'emotes') return -1;
          if (b.key === 'emotes') return 1;
        }
        const aExact = a.bestRank === 0 ? 0 : 1;
        const bExact = b.bestRank === 0 ? 0 : 1;
        return aExact - bExact || a.priority - b.priority;
      });

      const fragment = document.createDocumentFragment();
      for (const sec of sections) {
        const heading = document.createElement('h2');
        heading.textContent = sec.title;
        fragment.append(heading);
        for (const entry of sec.entries) {
          fragment.append(sec.render(entry));
        }
      }

      if (itemTotal || questHits.length || leveTotal || npcTotal || emoteTotal) {
        const footer = document.createElement('div');
        footer.className = 'lookup-footer';
        const footerLinks = [];
        if (emoteTotal) {
          const url = new URL(emotesUrl);
          url.searchParams.set('q', rawQuery);
          footerLinks.push([`查看全部 ${emoteTotal} 个动作 →`, url.href, (isSlashQuery || preferEmote) ? 0 : 5]);
        }
        if (itemTotal) {
          const url = new URL(itemsUrl);
          url.searchParams.set('q', rawQuery);
          footerLinks.push([`查看全部 ${itemTotal} 个物品 →`, url.href, preferQuest || preferLeve || preferNpc || preferEmote || isSlashQuery ? 1 : 0]);
        }
        if (questHits.length) {
          const url = new URL(questsUrl);
          url.searchParams.set('q', rawQuery);
          footerLinks.push([`查看全部 ${questHits.length} 个任务 →`, url.href, preferQuest ? 0 : 2]);
        }
        if (leveTotal) {
          const url = new URL(levesUrl);
          url.searchParams.set('q', rawQuery);
          footerLinks.push([`查看全部 ${leveTotal} 个理符 →`, url.href, preferLeve ? 0 : 3]);
        }
        if (npcTotal) {
          const url = new URL(npcsUrl);
          url.searchParams.set('q', rawQuery);
          footerLinks.push([`查看全部 ${npcTotal} 个 NPC →`, url.href, preferNpc ? 0 : 4]);
        }
        footerLinks.sort((a, b) => a[2] - b[2]);
        for (const [text, href] of footerLinks) {
          const a = document.createElement('a');
          a.href = href;
          a.textContent = text;
          footer.append(a);
        }
        fragment.append(footer);
      } else if (!dutyHits.length) {
        const empty = document.createElement('p');
        empty.textContent = '没有找到匹配的物品、任务、理符、副本、NPC 或情感动作';
        fragment.append(empty);
      }

      popup.replaceChildren(fragment);
      popup.hidden = false;
    } catch {
      if (signal.aborted || revision !== token) return;
      popup.textContent = '搜索建议暂不可用，可按回车前往目录搜索。';
      popup.hidden = false;
    }
  }

  form.addEventListener('submit', event => {
    const rawQuery = input.value.trim();
    if (!rawQuery) {
      event.preventDefault();
      return;
    }
    const isSlash = rawQuery.startsWith('/');
    const targetUrl = (isSlash && lastTotals.emotes > 0)
      ? emotesUrl
      : (lastTotals.items === 0 && lastTotals.quests === 0 && lastTotals.leves === 0 && lastTotals.duties === 0 && lastTotals.npcs === 0 && lastTotals.emotes > 0)
        ? emotesUrl
        : (lastTotals.items === 0 && lastTotals.quests === 0 && lastTotals.duties === 0 && lastTotals.npcs === 0 && lastTotals.emotes === 0 && lastTotals.leves > 0)
          ? levesUrl
          : (lastTotals.items === 0 && lastTotals.quests === 0 && lastTotals.leves === 0 && lastTotals.duties === 0 && lastTotals.emotes === 0 && lastTotals.npcs > 0)
            ? npcsUrl
            : (lastTotals.items === 0 && (lastTotals.quests > 0 || lastTotals.duties > 0))
              ? questsUrl
              : (lastTotals.quests === 0 && lastTotals.leves === 0 && lastTotals.duties === 0 && lastTotals.npcs === 0 && lastTotals.emotes === 0 && lastTotals.items > 0)
                ? itemsUrl
                : (preferEmote ? emotesUrl : preferLeve ? levesUrl : preferNpc ? npcsUrl : preferQuest ? questsUrl : itemsUrl);
    form.action = targetUrl.href;
  });

  input.addEventListener('input', event => { if (!event.isComposing) suggest(); }, { signal });
  input.addEventListener('compositionend', suggest, { signal });
  input.addEventListener('focus', suggest, { signal });
  form.addEventListener('focusout', event => { if (!form.contains(event.relatedTarget)) close(); }, { signal });
  document.addEventListener('pointerdown', event => { if (!form.contains(event.target)) close(); }, { signal });
  document.addEventListener('keydown', event => {
    if (event.isComposing || event.altKey || event.shiftKey || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return;
    event.preventDefault();
    input.focus();
    input.select();
  }, { signal });
  form.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); input.focus(); close(); return; }
    if (popup.hidden) return;
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    const links = [...popup.querySelectorAll('a')];
    if (!links.length) return;
    event.preventDefault();
    const current = links.indexOf(document.activeElement);
    links[current < 0 ? (event.key === 'ArrowDown' ? 0 : links.length - 1)
      : (current + (event.key === 'ArrowDown' ? 1 : -1) + links.length) % links.length].focus();
  }, { signal });
  form.dataset.lookupReady = '1';
  if (document.activeElement === input && input.value.trim()) suggest();
  return () => { close(); };
}

onPageMount(mountLookup);
