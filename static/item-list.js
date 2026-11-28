export function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function cardElement({id, name, kind, patch, detail, buffs, duration, icon, link}) {
  const card = element('div', null, 'item-card');
  const body = element('span', null, 'card-body');
  if (kind || patch) body.append(element('small', [kind, patch].filter(Boolean).join(' · '), 'card-kind'));
  body.append(element('small', `#${id}`, 'card-id'), element('strong', name));
  if (buffs?.length) {
    const list = element('span', null, 'card-buffs');
    for (const buff of buffs) {
      const line = element('small', buff.text, `card-buff${buff.selected ? ' is-selected' : ''}`);
      line.title = buff.text;
      list.append(line);
    }
    if (duration) list.append(element('small', duration, 'card-buff card-meta'));
    body.append(list);
  } else if (detail) {
    const line = element('small', detail, 'card-detail');
    line.title = detail;
    body.append(line);
  }
  link.append(icon, body);
  card.append(link);
  return card;
}

export function itemCard(item) {
  const li = element('li');
  li.append(cardElement(item));
  return li;
}
