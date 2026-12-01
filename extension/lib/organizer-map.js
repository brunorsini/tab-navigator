import { domainOf } from './result-view.js';
import { duplicateAddress, duplicateGroups } from './duplicates.js';

const day = 86_400_000;
const ages = [
  { key: 'week', label: 'Last 7 days', until: 7 },
  { key: '7-29-days', label: '7–29 days', until: 30 },
  { key: '1-3-months', label: '1–3 months', until: 90 },
  { key: '3-6-months', label: '3–6 months', until: 180 },
  { key: '6-months-plus', label: '6 months or older', until: Infinity },
  { key: 'unknown', label: 'Unknown' },
];

const sites = {
  Shopping: [
    'ae at ca cn co.jp co.uk co.za com com.au com.be com.br com.mx com.tr de eg es fr ie in it nl pl sa se sg'
      .split(' ')
      .map((suffix) => 'amazon.' + suffix),
    'com com.ar com.bo cl com.co co.cr com.do com.ec com.gt com.hn com.mx com.ni com.pa com.pe com.py com.sv com.uy com.ve'
      .split(' ')
      .map((suffix) => 'mercadolibre.' + suffix),
    [
      'mercadolivre.com.br',
      'mercadolivre.com',
      'ebay.com',
      'etsy.com',
      'ikea.com',
      'walmart.com',
      'aliexpress.com',
    ],
  ].flat(),
  Watch: [
    'youtube.com',
    'youtu.be',
    'vimeo.com',
    'twitch.tv',
    'netflix.com',
    'disneyplus.com',
    'primevideo.com',
  ],
  Social: [
    'facebook.com',
    'instagram.com',
    'linkedin.com',
    'reddit.com',
    'tiktok.com',
    'x.com',
    'twitter.com',
    'threads.net',
    'threads.com',
    'bsky.app',
  ],
  Work: [
    'github.com',
    'gitlab.com',
    'figma.com',
    'notion.so',
    'notion.com',
    'slack.com',
    'trello.com',
    'asana.com',
    'office.com',
    'microsoft365.com',
    'atlassian.net',
    'linear.app',
  ],
  Reading: [
    'wikipedia.org',
    'wikimedia.org',
    'medium.com',
    'substack.com',
    'theguardian.com',
    'bbc.com',
    'bbc.co.uk',
    'nytimes.com',
    'reuters.com',
    'apnews.com',
    'arxiv.org',
    'scielo.br',
  ],
};
const topicsByDomain = new Map(
  Object.entries(sites).flatMap(([topic, domains]) => domains.map((domain) => [domain, topic])),
);

const googleDomains = new Set(
  'com com.br com.ar com.au com.co com.mx co.in co.jp co.kr co.nz co.uk ca ch de es fr ie it nl pl pt se'
    .split(' ')
    .map((suffix) => 'google.' + suffix),
);
export const isGoogleDomain = (domain) => googleDomains.has(domain);

const googleServiceHosts = new Map(
  Object.entries({
    accounts: 'Google Account',
    books: 'Google Books',
    calendar: 'Google Calendar',
    classroom: 'Google Classroom',
    drive: 'Google Drive',
    gemini: 'Gemini',
    keep: 'Google Keep',
    mail: 'Gmail',
    maps: 'Google Maps',
    meet: 'Google Meet',
    news: 'Google News',
    notebooklm: 'NotebookLM',
    photos: 'Google Photos',
    scholar: 'Google Scholar',
    sheets: 'Google Sheets',
    slides: 'Google Slides',
    tasks: 'Google Tasks',
    translate: 'Google Translate',
  }),
);
const googleEditors = new Map(
  Object.entries({
    document: 'Google Docs',
    forms: 'Google Forms',
    presentation: 'Google Slides',
    spreadsheets: 'Google Sheets',
    drawings: 'Google Drawings',
  }),
);

function googleService(url, domain) {
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  const section = url.pathname.split('/')[1];
  if (host === domain || host === 'www.' + domain) {
    if (/^\/search\/?$/.test(url.pathname) && url.searchParams.get('q')?.trim())
      return 'Google Search';
    if (section === 'maps') return 'Google Maps';
    if (section === 'travel') return 'Google Travel';
  }
  if (host === 'docs.' + domain) return googleEditors.get(section) || 'Other Google pages';
  const subdomain = host.slice(0, -(domain.length + 1));
  return googleServiceHosts.get(subdomain) || 'Other Google pages';
}

function topicOf(url, domain) {
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (domain === 'google.com') {
    if (/^(docs|drive|mail|calendar|meet|keep|classroom)\.google\.com$/.test(host)) return 'Work';
    if (/^(news|books|scholar)\.google\.com$/.test(host)) return 'Reading';
    if (host === 'shopping.google.com') return 'Shopping';
  }
  // Private publishing suffixes can make each author's site its own domain.
  if (host.endsWith('.substack.com') || host.endsWith('.medium.com')) return 'Reading';
  if (topicsByDomain.has(domain)) return topicsByDomain.get(domain);
  if (/^\/(?:products?|produtos?)\/[^/]/i.test(url.pathname)) return 'Shopping';
  if (/^\/(?:articles?|news|blog|stories)\/[^/]/i.test(url.pathname)) return 'Reading';
  return 'Other sites';
}

function ageOf(lastAccessed, now) {
  if (!Number.isFinite(lastAccessed) || lastAccessed <= 0) return ages.at(-1);
  const days = (now - lastAccessed) / day;
  return ages.find((age) => days < age.until);
}

export function eligibleMapTabs(tabs) {
  return tabs.filter((tab) => !tab.pinned && duplicateAddress(tab) && URL.canParse(tab.url));
}

export function duplicateCopyCounts(tabs) {
  return new Map(duplicateGroups(tabs).map(({ url, copies }) => [url, copies.length]));
}

export function duplicateSummary(tabs, copyCounts) {
  const inside = new Map();
  for (const tab of tabs) {
    const url = duplicateAddress(tab);
    if (copyCounts.has(url)) inside.set(url, (inside.get(url) || 0) + 1);
  }
  let extra = 0,
    repeated = 0,
    outside = 0;
  for (const [url, count] of inside) {
    if (count > 1) repeated++;
    extra += count - 1;
    outside += copyCounts.get(url) - count;
  }
  return { extra, repeated, outside };
}

function node(groups, key, label) {
  if (!groups.has(key)) groups.set(key, { key, label, tabs: [], children: new Map() });
  return groups.get(key);
}

function serviceNode(groups, tab, domain, prefix = '') {
  const label = googleService(new URL(tab.url), domain);
  return node(groups, prefix + 'service:' + label.toLowerCase().replaceAll(' ', '-'), label);
}

function bySize(a, b) {
  return b.tabs.length - a.tabs.length || a.key.localeCompare(b.key, 'en');
}

function finalize(group) {
  return { ...group, children: [...group.children.values()].sort(bySize).map(finalize) };
}

export function mapGroups(tabs, mode, now = Date.now()) {
  const groups = new Map();
  for (const tab of eligibleMapTabs(tabs)) {
    const domain = domainOf(tab.url);
    let parent;
    if (mode === 'service' && isGoogleDomain(domain)) {
      parent = serviceNode(groups, tab, domain);
    } else if (mode === 'domain' || mode === 'service') {
      parent = node(groups, 'domain:' + domain, domain);
      if (isGoogleDomain(domain))
        serviceNode(parent.children, tab, domain, parent.key + '/').tabs.push(tab);
    } else {
      const topic = topicOf(new URL(tab.url), domain);
      const topicKey = 'topic:' + topic.toLowerCase().replaceAll(' ', '-');
      if (mode === 'age') {
        const age = ageOf(tab.lastAccessed, now);
        parent = node(groups, 'age:' + age.key, age.label);
        node(parent.children, parent.key + '/' + topicKey, topic).tabs.push(tab);
      } else {
        parent = node(groups, topicKey, topic);
        node(parent.children, parent.key + '/domain:' + domain, domain).tabs.push(tab);
      }
    }
    parent.tabs.push(tab);
  }
  if (mode === 'domain') {
    for (const group of groups.values()) {
      if (group.children.size === 1) group.children.clear();
    }
  }
  const ordered =
    mode === 'age'
      ? ages.map(({ key }) => groups.get('age:' + key)).filter(Boolean)
      : [...groups.values()].sort(bySize);
  return ordered.map(finalize);
}
