const TAU = Math.PI * 2;
const nestedRings = [
  { inner: 76, outer: 126 },
  { inner: 130, outer: 177 },
  { inner: 181, outer: 216 },
];
const siteRings = [
  { inner: 76, outer: 143 },
  { inner: 147, outer: 216 },
];
const topicColors = ['shopping', 'watch', 'social', 'work', 'reading', 'other-sites'];
// Keep the familiar Google products in the same colors after a whole service closes.
const serviceColors = [
  'google-search',
  'google-photos',
  'gmail',
  'google-maps',
  'google-sheets',
  'notebooklm',
  'google-docs',
  'google-drive',
];
let renderId = 0;

export function mapColor(group, index = 0) {
  const topic = topicColors.indexOf(group.key.replace(/^topic:/, ''));
  const service = group.key.startsWith('service:') ? serviceColors.indexOf(group.key.slice(8)) : -1;
  if (group.key.startsWith('remainder:')) return 'var(--map-color-other)';
  return `var(--map-color-${topic >= 0 ? topic : service >= 0 ? service : index % 8})`;
}

const point = (r, a) => [r * Math.cos(a), r * Math.sin(a)].map((n) => Number(n.toFixed(3)));

// Two arcs also handle a complete circle, whose start and end points coincide.
function arc(r, start, end) {
  const sweep = Number(end > start);
  const mid = (start + end) / 2;
  return `A${r},${r} 0 0 ${sweep} ${point(r, mid)} A${r},${r} 0 0 ${sweep} ${point(r, end)}`;
}

function sector(inner, outer, start, end) {
  return `M${point(outer, start)} ${arc(outer, start, end)} L${point(inner, end)} ${arc(inner, end, start)} Z`;
}

function captionArc(r, start, end) {
  if (Math.sin((start + end) / 2) > 0) [start, end] = [end, start];
  return `M${point(r, start)} ${arc(r, start, end)}`;
}

function visibleGroups(groups, span, radius, parentKey) {
  const total = groups.reduce((sum, group) => sum + group.tabs.length, 0);
  const visible = [],
    remainder = [];
  for (const group of groups) {
    if (!group.tabs.length) continue;
    if (visible.length < 12 && (group.tabs.length / total) * span * radius >= 9)
      visible.push(group);
    else remainder.push(group);
  }
  // A session can have hundreds of one-tab sites. Named alphabetical ranges
  // keep that view explorable even when no single site could fill a wedge.
  const domains = remainder.every((group) => group.key.split('/').at(-1).startsWith('domain:'));
  if (!visible.length && domains && remainder.length > 1) {
    const sorted = remainder.sort((a, b) => a.label.localeCompare(b.label));
    const limit = Math.max(1, Math.min(8, Math.floor((span * radius) / 23)));
    const size = Math.ceil(sorted.length / limit);
    for (let i = 0; i < sorted.length; i += size) {
      const children = sorted.slice(i, i + size);
      if (children.length === 1) {
        visible.push(children[0]);
        continue;
      }
      const first = children[0].label,
        last = children.at(-1).label;
      let prefix = 2;
      while (
        prefix < Math.max(first.length, last.length) &&
        first.slice(0, prefix) === last.slice(0, prefix)
      )
        prefix++;
      visible.push({
        key: `range:${parentKey}/${i}`,
        label: `Sites · ${first.slice(0, prefix)}–${last.slice(0, prefix)}`,
        children,
        tabs: children.flatMap((group) => group.tabs),
      });
    }
    return visible;
  }
  if (remainder.length === 1) visible.push(remainder[0]);
  else if (remainder.length) {
    visible.push({
      key: `remainder:${parentKey}`,
      label: domains ? 'Other sites' : 'Other groups',
      tabs: remainder.flatMap((group) => group.tabs),
      children: remainder,
    });
  }
  return visible;
}

// A thin band can represent hundreds of tabs. Bundle adjacent tabs in that
// branch so the smallest pieces still have a usable pointer target.
function tabSlices(group, span, radius) {
  const max = Math.max(1, Math.min(18, Math.floor((span * radius) / 17)));
  const size = Math.ceil(group.tabs.length / max);
  const slices = [];
  for (let start = 0; start < group.tabs.length; start += size) {
    const tabs = group.tabs.slice(start, start + size);
    const first = tabs[0];
    slices.push({
      key: `${group.key}/tabs:${first.tabId ?? start}`,
      label:
        tabs.length === 1
          ? first.title || first.url || 'Untitled tab'
          : `Tabs ${start + 1}–${start + tabs.length}`,
      tabs,
      children: [],
    });
  }
  return slices;
}

export function renderTabMap(
  container,
  groups,
  { onSelect, onPreview, label = 'Open tabs', total } = {},
) {
  const doc = container.ownerDocument;
  const sites = groups.every((group) => group.key.startsWith('domain:'));
  const rings = !sites && groups.some((group) => group.children?.length) ? nestedRings : siteRings;
  const svgNode = (name, attributes = {}) => {
    const node = doc.createElementNS('http://www.w3.org/2000/svg', name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    return node;
  };
  const map = doc.createElement('div');
  map.className = 'tab-map';
  const id = `tab-map-${++renderId}`;
  const svg = svgNode('svg', {
    viewBox: '-225 -225 450 450',
    role: 'group',
    tabindex: '-1',
    'aria-label': label,
    'aria-describedby': id + '-keys',
  });
  const desc = svgNode('desc', { id: id + '-keys' });
  desc.textContent =
    'Use the arrow keys to explore the rings. Press Enter or Space to open a group.';
  const defs = svgNode('defs');
  svg.append(desc, defs);
  const readout = doc.createElement('div'),
    value = doc.createElement('strong'),
    caption = doc.createElement('span');
  readout.className = 'tab-map-readout';
  readout.setAttribute('aria-hidden', 'true');
  readout.append(value, caption);
  const sum = groups.reduce((n, group) => n + group.tabs.length, 0);
  function center(group) {
    value.textContent = (group ? group.tabs.length : (total ?? sum)).toLocaleString();
    caption.textContent = group?.label || label;
  }
  center(null);

  const elements = new Map(),
    rows = rings.map(() => []);
  const branches = [],
    rootIndices = new Map(groups.map((group, i) => [group, i]));
  let roving, hovered, focused, active;

  function preview(item) {
    if (active === item) return;
    active?.node.removeAttribute('data-active');
    item?.node.setAttribute('data-active', '');
    for (const branch of branches)
      branch.toggleAttribute('data-muted', Boolean(item && branch !== item.branch));
    active = item;
    center(item?.group);
    onPreview?.(item?.group ?? null);
  }

  function draw(items, start, span, depth, parent) {
    const { inner, outer } = rings[depth],
      r = (inner + outer) / 2;
    const weight = items.reduce((n, item) => n + item.tabs.length, 0);
    let angle = start;
    for (const [index, group] of items.entries()) {
      const width = (span * group.tabs.length) / weight,
        end = angle + width;
      const branch = parent?.branch ?? svgNode('g', { class: 'tab-map-branch' });
      if (!parent) {
        branch.style.setProperty('--map-branch', mapColor(group, rootIndices.get(group) ?? index));
        branches.push(branch);
        svg.append(branch);
      }
      const node = svgNode('g', {
        class: 'tab-map-sector',
        role: 'button',
        tabindex: '-1',
        'data-depth': depth,
        'data-map-key': group.key,
        'aria-label': `${group.label}, ${group.tabs.length.toLocaleString()} ${group.tabs.length === 1 ? 'tab' : 'tabs'}`,
      });
      // Keep a stationary hit area while the visible shape lifts on hover.
      const gap = width >= TAU - 1e-6 ? 0 : Math.min(width / 9, 1.2 / r);
      const d = sector(inner, outer, angle + gap, end - gap);
      const shape = svgNode('path', { class: 'tab-map-wedge', d, 'aria-hidden': 'true' });
      const hit = svgNode('path', { class: 'tab-map-hit', d });
      const [dx, dy] = point(2, angle + width / 2);
      shape.style.setProperty('--map-dx', dx + 'px');
      shape.style.setProperty('--map-dy', dy + 'px');
      const tint = depth === 0 ? 0 : depth === 1 ? 12 + (index % 3) * 6 : 30 + (index % 3) * 8;
      shape.style.setProperty('--map-tint', tint + '%');
      node.append(shape, hit);
      const item = { node, group, branch, parent, depth, children: [] };
      rows[depth].push(item);
      parent?.children.push(item);
      elements.set(node, item);
      branch.append(node);

      const available = width * r - 15;
      const displayed = group.label.length > 23 ? group.label.slice(0, 22) + '…' : group.label;
      if (
        depth <= 1 &&
        !group.key.includes('/tabs:') &&
        available >= Math.max(depth ? 64 : 42, displayed.length * 6.8)
      ) {
        const pathId = `${id}-label-${elements.size}`;
        defs.append(svgNode('path', { id: pathId, d: captionArc(r, angle, end) }));
        const text = svgNode('text', {
          class: 'tab-map-caption',
          dy: '0.34em',
          'aria-hidden': 'true',
        });
        const line = svgNode('textPath', {
          href: '#' + pathId,
          startOffset: '50%',
          'text-anchor': 'middle',
        });
        line.textContent = displayed;
        text.append(line);
        node.append(text);
      }
      if (depth < rings.length - 1 && width * outer >= 9) {
        const nextR = rings[depth + 1].outer;
        // A bundle of individual tabs is the endpoint of this branch.
        if (group.children?.length)
          draw(
            visibleGroups(group.children, width, nextR, group.key),
            angle,
            width,
            depth + 1,
            item,
          );
        else if (!group.key.includes('/tabs:'))
          draw(tabSlices(group, width, nextR), angle, width, depth + 1, item);
      }
      angle = end;
    }
  }

  draw(visibleGroups(groups, TAU, rings[0].outer, 'root'), -Math.PI / 2, TAU, 0, null);
  if (!branches.length)
    svg.append(svgNode('circle', { class: 'tab-map-empty', r: 101, 'aria-hidden': 'true' }));
  roving = rows[0][0];
  roving?.node.setAttribute('tabindex', '0');
  const itemFor = (target) => elements.get(target?.closest?.('[data-map-key]'));
  svg.addEventListener('pointerover', (event) => {
    hovered = itemFor(event.target);
    preview(hovered ?? focused);
  });
  svg.addEventListener('pointerout', (event) => {
    hovered = itemFor(event.relatedTarget);
    preview(hovered ?? focused);
  });
  svg.addEventListener('focusin', (event) => {
    focused = itemFor(event.target);
    if (focused) {
      roving?.node.setAttribute('tabindex', '-1');
      roving = focused;
      roving.node.setAttribute('tabindex', '0');
    }
    preview(focused);
  });
  svg.addEventListener('focusout', (event) => {
    focused = itemFor(event.relatedTarget);
    preview(focused ?? hovered);
  });
  svg.addEventListener('click', (event) => {
    const item = itemFor(event.target);
    if (item) onSelect?.(item.group);
  });
  svg.addEventListener('keydown', (event) => {
    const item = itemFor(event.target);
    if (!item) return;
    const row = rows[item.depth],
      index = row.indexOf(item);
    let target;
    switch (event.key) {
      case 'Enter':
      case ' ':
        event.preventDefault();
        if (!event.repeat) onSelect?.(item.group);
        return;
      case 'ArrowLeft':
        target = row[(index + row.length - 1) % row.length];
        break;
      case 'ArrowRight':
        target = row[(index + 1) % row.length];
        break;
      case 'ArrowUp':
        target = item.parent;
        break;
      case 'ArrowDown':
        target = item.children[0];
        break;
      case 'Home':
        target = row[0];
        break;
      case 'End':
        target = row.at(-1);
        break;
      default:
        return;
    }
    event.preventDefault();
    target?.node.focus();
  });
  map.append(svg, readout);
  container.replaceChildren(map);
}
