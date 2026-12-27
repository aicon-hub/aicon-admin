/* AiCoN Admin - compose, preview and publish posts to the AiCoN site repo.
   No third-party scripts. Token lives only in this browser's localStorage. */
'use strict';

const SITE_BASE = 'https://aicon-hub.github.io/';
const LS_KEY = 'aicon-admin-settings';
const LS_DRAFT = 'aicon-admin-draft';

const TYPES = {
  ai:          { label: 'AI tool',              cat: 'ai',           chip: 'AI TOOL' },
  app:         { label: 'Android app',          cat: 'apps',         chip: 'FREE APP' },
  pc:          { label: 'PC / Linux tool',      cat: 'pc-tools',     chip: 'FREE TOOL' },
  scholarship: { label: 'Scholarship',          cat: 'scholarships', chip: 'SCHOLARSHIP' },
  govt:        { label: 'Govt service / scheme',cat: 'government',   chip: 'GOVT SERVICE' },
  safety:      { label: 'Digital safety',       cat: 'safety',       chip: 'DIGITAL SAFETY' },
  learning:    { label: 'Learning',             cat: 'learning',     chip: 'FREE LEARNING' },
  offer:       { label: 'Offer',                cat: 'offers',       chip: 'OFFER' },
  event:       { label: 'Event',                cat: 'events',       chip: 'EVENT' },
  news:        { label: 'News / alert',         cat: 'other',        chip: 'NEWS' },
  other:       { label: 'Other',                cat: 'other',        chip: 'FREE RESOURCE' },
};
const CATS = ['ai','apps','pc-tools','linux','safety','scholarships','government','offers','events','learning','other'];

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const escAttr = esc;
const clean = s => String(s).replace(/[\u2013\u2014]/g,'-').trim();

/* ---------- settings ---------- */
function settings(){ try { return JSON.parse(localStorage.getItem(LS_KEY)) || {}; } catch(e){ return {}; } }
function saveSettings(patch){ const s = Object.assign(settings(), patch); localStorage.setItem(LS_KEY, JSON.stringify(s)); return s; }
function repoName(){ return (settings().repo || 'aicon-hub/aicon-hub.github.io').trim(); }
function token(){ return (settings().token || '').trim(); }

function setConn(state, text){
  const d = $('conn-dot'); d.className = 'dot' + (state ? ' ' + state : '');
  $('conn-text').textContent = text;
}

/* ---------- github api ---------- */
async function gh(path, opts = {}){
  const t = token();
  if (!t) throw new Error('No token saved. Open Setup and paste your GitHub token.');
  const r = await fetch('https://api.github.com' + path, Object.assign({
    headers: {
      'Authorization': 'Bearer ' + t,
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    }
  }, opts));
  if (!r.ok) {
    let msg = r.status + ' ' + r.statusText;
    try { const j = await r.json(); if (j.message) msg += ': ' + j.message; } catch(e){}
    const err = new Error(msg); err.status = r.status; throw err;
  }
  return r.status === 204 ? null : r.json();
}

const b64encodeText = s => btoa(unescape(encodeURIComponent(s)));
function b64decodeText(b){
  const bin = atob(b.replace(/\n/g,''));
  const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}
function posterPath(st, shape){
  return 'assets/' + st.slug + '/' + (shape === 'tall' ? 'poster-1080x1920.png' : 'poster-1080x1080.png');
}
/* Replace the card for this post if one is already there, so a revision never leaves two. */
function replaceOrInsertCard(idx, card, slug){
  let found = false;
  const out = idx.replace(/<article\b[^>]*class="guide-card"[^>]*>[\s\S]*?<\/article>/g, full => {
    if (!found && full.indexOf('/posts/' + slug + '.html') !== -1) { found = true; return card; }
    return full;
  });
  if (found) return out;
  const at = idx.indexOf('<article class="guide-card"');
  if (at === -1) throw new Error('Could not find the card list inside posts/index.html. The site template may have changed.');
  return idx.slice(0, at) + card + '\n' + idx.slice(at);
}
const readFileDataURL = f => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(r.result);
  r.onerror = rej;
  r.readAsDataURL(f);
});
const readFileB64 = f => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(r.result.split(',')[1]);
  r.onerror = rej;
  r.readAsDataURL(f);
});

/* One atomic commit with several files. files: [{path, text} or {path, b64}] */
async function commitFiles(files, message, log){
  const repo = repoName();
  log('Reading main branch...');
  const ref = await gh('/repos/' + repo + '/git/ref/heads/main');
  const baseSha = ref.object.sha;
  const baseCommit = await gh('/repos/' + repo + '/git/commits/' + baseSha);
  log('Creating ' + files.length + ' file blob(s)...');
  const tree = [];
  for (const f of files) {
    const blob = await gh('/repos/' + repo + '/git/blobs', {
      method: 'POST',
      body: JSON.stringify(f.b64 ? { content: f.b64, encoding: 'base64' } : { content: f.text, encoding: 'utf-8' }),
    });
    tree.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha });
  }
  log('Building commit...');
  const newTree = await gh('/repos/' + repo + '/git/trees', {
    method: 'POST', body: JSON.stringify({ base_tree: baseCommit.tree.sha, tree }),
  });
  const commit = await gh('/repos/' + repo + '/git/commits', {
    method: 'POST', body: JSON.stringify({ message, tree: newTree.sha, parents: [baseSha] }),
  });
  /* The base is read fresh from main above and this update is never forced, so if main moved
     meanwhile GitHub rejects it and nothing lands. A post deleted upstream stays deleted. */
  try {
    await gh('/repos/' + repo + '/git/refs/heads/main', {
      method: 'PATCH', body: JSON.stringify({ sha: commit.sha }),
    });
  } catch (e) {
    if (e.status === 409 || e.status === 422) throw new Error('main changed while this was being published, so nothing was written. Publish again.');
    throw e;
  }
  log('Pushed: ' + commit.sha.slice(0, 7));
  return commit;
}

/* ---------- form state ---------- */
function fillSelect(sel, items, withLabels){
  sel.innerHTML = '';
  for (const it of items) {
    const o = document.createElement('option');
    if (withLabels) { o.value = it[0]; o.textContent = it[1]; }
    else { o.value = it; o.textContent = it; }
    sel.appendChild(o);
  }
}

function todayISO(){
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
}

function fmtDate(iso){
  if (!iso) return '';
  const months = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  const p = iso.split('-');
  if (p.length !== 3) return iso;
  return String(parseInt(p[2],10)) + ' ' + months[parseInt(p[1],10)-1] + ' ' + p[0];
}

function slugify(s){
  return clean(s).toLowerCase()
    .replace(/['\u2019]/g,'')
    .replace(/[^a-z0-9]+/g,'-')
    .replace(/^-+|-+$/g,'')
    .slice(0, 90);
}

let iconFile = null;
let iconURL = null;

function formState(){
  const type = $('f-type').value;
  return {
    type,
    chip: clean($('f-chip').value) || TYPES[type].chip,
    cat: $('f-cat').value,
    date: $('f-date').value || todayISO(),
    slug: slugify($('f-slug').value || $('f-title').value),
    title: clean($('f-title').value),
    summary: clean($('f-summary').value),
    lead: clean($('f-lead').value),
    facts: $('f-facts').value.split('\n').map(clean).filter(Boolean),
    body: $('f-body').value,
    deadline: $('f-deadline').value,
    deadlineLabel: clean($('f-deadline-label').value),
    links: $('f-links').value.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
      const i = l.indexOf('|');
      return i === -1 ? { label: l.trim(), url: l.trim() } : { label: clean(l.slice(0,i)), url: l.slice(i+1).trim() };
    }),
    tested: $('f-tested').checked,
    testedNote: clean($('f-tested-note').value),
    govt: $('f-govt').checked,
    source: clean($('f-source').value),
    mlTitle: clean($('f-ml-title').value),
    mlBody: $('f-ml-body').value,
    extra: extraState(type),
  };
}

/* Type-specific extra fields */
const EXTRA_FIELDS = {
  app: [
    { id: 'play', label: 'Play Store link', ph: 'https://play.google.com/store/apps/details?id=...' },
    { id: 'fdroid', label: 'F-Droid / source link (optional)', ph: 'https://f-droid.org/...' },
  ],
  news: [
    { id: 'source', label: 'Reporting source', ph: 'Reuters, PIB, official blog...' },
  ],
};
function extraState(type){
  const out = {};
  for (const f of (EXTRA_FIELDS[type] || [])) {
    const el = $('x-' + f.id);
    if (el) out[f.id] = clean(el.value);
  }
  return out;
}
function renderExtra(){
  const type = $('f-type').value;
  const wrap = $('type-extra');
  wrap.innerHTML = '';
  for (const f of (EXTRA_FIELDS[type] || [])) {
    const l = document.createElement('label');
    l.className = 'fld';
    l.innerHTML = '<span>' + esc(f.label) + '</span>';
    const inp = document.createElement('input');
    inp.type = 'text'; inp.id = 'x-' + f.id; inp.placeholder = f.ph || ''; inp.spellcheck = false;
    l.appendChild(inp);
    wrap.appendChild(l);
  }
}

/* ---------- body markup -> html ---------- */
function bodyToHtml(src){
  const lines = src.split('\n');
  let html = '', list = null;
  const closeList = () => { if (list) { html += '</' + list + '>\n'; list = null; } };
  for (const raw of lines) {
    const line = raw.trimEnd();
    const t = line.trim();
    let m;
    if (!t) { closeList(); continue; }
    if ((m = t.match(/^##\s+(.+)/))) { closeList(); html += '<h2>' + esc(clean(m[1])) + '</h2>\n'; }
    else if ((m = t.match(/^-\s+(.+)/))) { if (list !== 'ul') { closeList(); html += '<ul>\n'; list = 'ul'; } html += '<li>' + esc(clean(m[1])) + '</li>\n'; }
    else if ((m = t.match(/^\d+[.)]\s+(.+)/))) { if (list !== 'ol') { closeList(); html += '<ol>\n'; list = 'ol'; } html += '<li>' + esc(clean(m[1])) + '</li>\n'; }
    else if ((m = t.match(/^>\s+(.+)/))) { closeList(); html += '<p><strong>' + esc(clean(m[1])) + '</strong></p>\n'; }
    else { closeList(); html += '<p>' + esc(clean(t)) + '</p>\n'; }
  }
  closeList();
  return html;
}

/* ---------- article html ---------- */
function iconPath(st){
  if (!iconFile) return null;
  const ext = (iconFile.name.match(/\.([a-z0-9]+)$/i) || [null,'png'])[1].toLowerCase().replace('jpeg','jpg').replace('svg','svg');
  return 'assets/2026/howto/' + st.slug + '-logo.' + ext;
}

function buildArticle(st){
  const d = fmtDate(st.date);
  const url = SITE_BASE + 'posts/' + st.slug + '.html';
  const icon = iconPath(st);
  const iconAbs = icon ? SITE_BASE + icon : '';
  const firstLink = st.links[0];

  const govt = !!st.govt;
  const mlTitle = govt ? esc(st.mlTitle || st.title) : '';
  const mlBody = govt ? bodyToHtml(st.mlBody || '') : '';
  const langToggle = govt
    ? '<div class="lang-toggle" role="group" aria-label="Language"><button type="button" data-l="en" aria-pressed="true">English</button><button type="button" data-l="ml" aria-pressed="false" lang="ml">മലയാളം</button></div>'
    : '';

  const facts = st.facts.length
    ? '<h2>Quick facts</h2>\n<ul>\n' + st.facts.map(f => '<li>' + esc(f) + '</li>').join('\n') + '\n</ul>\n' : '';
  const deadline = st.deadline
    ? '<h2>Last date</h2>\n<p><strong>' + esc(st.deadlineLabel || ('Last date: ' + fmtDate(st.deadline))) + '</strong> (' + esc(fmtDate(st.deadline)) + '). Check the official notice before applying; dates can change.</p>\n' : '';
  const tested = st.tested
    ? '<p><strong>Tested by AiCoN:</strong> ' + esc(st.testedNote || 'checked against the official source before publishing') + '</p>\n' : '';
  const sources = st.links.length
    ? '<p>Sources checked ' + esc(d) + ':</p>\n<ul>\n' +
      st.links.map(l => '<li><a href="' + escAttr(l.url) + '" rel="noopener" target="_blank">' + esc(l.label) + '</a></li>').join('\n') +
      '\n</ul>\n' : '';
  const access = firstLink
    ? '<p><a class="btn-orange" href="' + escAttr(firstLink.url) + '" rel="noopener" target="_blank">Open ' + esc(firstLink.label) + '</a></p>\n' : '';

  const logoImg = icon
    ? '<img class="pub-logo" src="../' + escAttr(icon) + '" alt="' + escAttr(st.title) + ' logo" width="76" height="76" style="display:block;width:76px;height:76px;object-fit:contain;border-radius:16px;padding:5px;margin:12px 0 8px;background:#fff"/>' : '';

  const jsonld = JSON.stringify({
    '@context': 'https://schema.org', '@type': 'Article',
    headline: st.title, description: st.summary || st.lead.slice(0, 200),
    datePublished: st.date, inLanguage: 'en-IN',
    mainEntityOfPage: url,
    author: { '@type': 'Organization', name: 'AiCoN' },
    publisher: { '@type': 'Organization', name: 'AiCoN' },
  });

  return '<!DOCTYPE html>\n\n<html lang="en-IN"><head><script src="../assets/2026/theme.js?v=20261105bj"></script>\n' +
'<meta charset="utf-8"/>\n<meta content="width=device-width,initial-scale=1" name="viewport"/>\n' +
'<title>' + esc(st.title) + ' | AiCoN</title>\n' +
'<link href="' + url + '" rel="canonical"/>\n' +
'<meta content="index,follow,max-image-preview:large" name="robots"/>\n' +
'<meta content="' + st.date + '" property="article:published_time"/>\n' +
'<script type="application/ld+json">' + jsonld + '</script>\n' +
'<link href="https://fonts.googleapis.com" rel="preconnect"/><link crossorigin="" href="https://fonts.gstatic.com" rel="preconnect"/>\n' +
'<link href="../assets/2026/style.css?v=20261021dates1" rel="stylesheet"/><link href="../assets/2026/article.css?v=20261021dates1" rel="stylesheet"/>' +
'<link href="https://fonts.googleapis.com/css2?family=Comfortaa:wght@500&amp;family=Inter:wght@400;500;600;700&amp;family=Poppins:wght@400;500;600;700&amp;display=swap" rel="stylesheet"/>' +
'<link href="../assets/2026/theme.css?v=20261021dates1" rel="stylesheet"/>\n' +
'<link href="../assets/2026/cinema.css?v=20261015smooth1" rel="stylesheet"/><script defer="" src="../assets/2026/cinema.js?v=20261015smooth1"></script>\n' +
'<link href="../assets/2026/refresh-2026.css?v=1" rel="stylesheet"/>\n' +
(govt ? '<style>' + LANG_CSS + '</style>\n' : '') +
'<meta name="description" content="' + escAttr(st.summary) + '"/>\n' +
'<meta property="og:type" content="article"/>\n<meta property="og:site_name" content="AiCoN"/>\n' +
'<meta property="og:title" content="' + escAttr(st.title) + '"/>\n' +
'<meta property="og:description" content="' + escAttr(st.summary) + '"/>\n' +
'<meta property="og:url" content="' + url + '"/>\n' +
'<meta name="twitter:card" content="' + (iconAbs ? 'summary_large_image' : 'summary') + '"/>\n' +
'<meta name="twitter:title" content="' + escAttr(st.title) + '"/>\n' +
'<meta name="twitter:description" content="' + escAttr(st.summary) + '"/>\n' +
(iconAbs ? '<meta property="og:image" content="' + iconAbs + '"/>\n<meta name="twitter:image" content="' + iconAbs + '"/>\n' : '') +
'</head><body>\n' +
'<header class="top"><div class="wrap"><a class="brand" href="../index.html">Ai<span>CoN</span></a><nav><a href="index.html">Posts</a><a href="../index.html#contact">Contact</a><a href="about-aicon.html">About AiCoN</a></nav></div></header>\n' +
'<main class="wrap">\n' +
'<p class="crumbs"><a href="../index.html">Home</a> / <a href="index.html">Posts</a> / ' + esc(st.title.split(':')[0]) + '</p>\n' +
'<article class="post"' + (govt ? ' data-lang="en"' : '') + '><span class="chip">' + esc(st.chip) + '</span>' + logoImg + langToggle +
(govt ? '<div class="l-en" lang="en-IN">' : '') +
'<h1>' + esc(st.title) + '</h1>' +
'<p class="meta">By AiCoN | Published ' + esc(d) + ' | Sources checked ' + esc(d) + '</p>' +
'<p class="lead">' + esc(st.lead) + '</p>\n' +
access + tested + facts + bodyToHtml(st.body) + deadline + (govt ? GOVT_DISCLAIMER + '\n' : '') + sources +
'<p><a href="index.html">Back to all posts</a></p>\n' +
(govt ? '</div><div class="l-ml" lang="ml"><h1 lang="ml">' + mlTitle + '</h1>\n' + mlBody + GOVT_DISCLAIMER_ML + '</div>' : '') +
'</article></main>\n' +
'<footer><div class="wrap">&copy; 2026 AiCoN | Your Trusted Tech Companion<br/>Every tool and link verified before sharing.<br/>' +
'<a href="https://whatsapp.com/channel/0029VawGIGTD38CRJde0fl1c">WhatsApp</a> &middot; <a href="https://t.me/AiCoN4tech">Telegram</a> &middot; ' +
'<a href="mailto:aicon4tech@proton.me">aicon4tech@proton.me</a> &middot; <a href="mailto:aicon4tech@gmail.com">aicon4tech@gmail.com</a></div></footer>\n' +
(govt ? '<script>' + LANG_JS + '</script>\n' : '') +
'</body></html>\n';
}

/* ---------- card html for posts/index.html ---------- */
const FALLBACK_SVG = '<svg class="micon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M18.5 15.5l.9 2.6 2.6.9-2.6.9-.9 2.6-.9-2.6-2.6-.9 2.6-.9z"/></svg>';

/* Government posts: English/Malayalam toggle, same markup as the live site. */
const LANG_CSS = '.lang-toggle{display:flex;gap:8px;margin:14px 0 18px}.lang-toggle button{min-height:44px;padding:8px 20px;border-radius:999px;border:1px solid var(--brand-orange,#ff6b2c);background:transparent;color:inherit;font:inherit;font-weight:600;cursor:pointer}.lang-toggle button[aria-pressed=true]{background:var(--brand-orange,#ff6b2c);color:#16100c}.post[data-lang=en] .l-ml,.post[data-lang=ml] .l-en{display:none}.l-ml{font-family:"Noto Sans Malayalam","Manjari","Nirmala UI","Kohinoor Malayalam",system-ui,sans-serif;line-height:1.75}';
const LANG_JS = 'document.addEventListener("click",function(e){var b=e.target.closest(".lang-toggle button");if(!b)return;var p=b.closest(".post");p.setAttribute("data-lang",b.dataset.l);p.querySelectorAll(".lang-toggle button").forEach(function(x){x.setAttribute("aria-pressed",x===b?"true":"false")})});';
const GOVT_DISCLAIMER = '<p><strong>Explainer by AiCoN - not a government publication.</strong> Details can change; check the official source before you act.</p>';
const GOVT_DISCLAIMER_ML = '<p><strong>AiCoN \u0d35\u0d3f\u0d36\u0d26\u0d40\u0d15\u0d30\u0d23\u0d02 - \u0d38\u0d7c\u0d15\u0d4d\u0d15\u0d3e\u0d7c \u0d2a\u0d4d\u0d30\u0d38\u0d3f\u0d26\u0d4d\u0d27\u0d40\u0d15\u0d30\u0d23\u0d2e\u0d32\u0d4d\u0d32.</strong> \u0d35\u0d3f\u0d36\u0d26\u0d3e\u0d02\u0d36\u0d19\u0d4d\u0d19\u0d7e \u0d2e\u0d3e\u0d31\u0d3e\u0d02; \u0d14\u0d26\u0d4d\u0d2f\u0d4b\u0d17\u0d3f\u0d15 \u0d09\u0d31\u0d35\u0d3f\u0d1f\u0d02 \u0d2a\u0d30\u0d3f\u0d36\u0d4b\u0d27\u0d3f\u0d15\u0d4d\u0d15\u0d41\u0d15.</p>';
const ML_DISCLAIMER_LINE = 'AiCoN \u0d35\u0d3f\u0d36\u0d26\u0d40\u0d15\u0d30\u0d23\u0d02 - \u0d38\u0d7c\u0d15\u0d4d\u0d15\u0d3e\u0d7c \u0d2a\u0d4d\u0d30\u0d38\u0d3f\u0d26\u0d4d\u0d27\u0d40\u0d15\u0d30\u0d23\u0d2e\u0d32\u0d4d\u0d32.';

function buildCard(st){
  const d = fmtDate(st.date);
  const url = SITE_BASE + 'posts/' + st.slug + '.html';
  const icon = iconPath(st);
  const media = icon
    ? '<a class="guide-media" href="../posts/' + st.slug + '.html"><img src="' + SITE_BASE + icon + '" alt="' + escAttr(st.title) + '" loading="lazy"/></a>'
    : '<a class="guide-media mono cat-' + escAttr(st.cat) + '" href="../posts/' + st.slug + '.html">' + FALLBACK_SVG + '</a>';
  const search = (st.title + ' ' + st.summary + ' ' + st.chip.toLowerCase() + ' ' + d).toLowerCase().replace(/["']/g,'').replace(/\s+/g,' ').trim();
  const dl = st.deadline
    ? ' data-deadlines=\'[{"date":"' + st.deadline + '","label":"' + escAttr(st.deadlineLabel || ('Last date ' + fmtDate(st.deadline))).replace(/'/g, '&#39;') + '"}]\' data-expires="' + escAttr(st.deadline) + '"'
    : '';
  return '<article class="guide-card" data-categories="' + escAttr(st.cat) + '" data-search="' + escAttr(search) + '"' + dl + '>' +
    media +
    '<div class="guide-body"><div class="guide-meta"><span class="tag">' + esc(st.chip) + '</span><small>' + esc(d) + '</small></div>' +
    '<h3><a href="../posts/' + st.slug + '.html">' + esc(st.title) + '</a></h3>' +
    '<p>' + esc(st.summary) + '</p>' +
    '<a class="read-link" href="../posts/' + st.slug + '.html">Read guide</a></div></article>';
}

/* ---------- captions ---------- */
function captions(st){
  const url = SITE_BASE + 'posts/' + st.slug + '.html';
  const desc = st.summary.split(/(?<=[.!?])\s+/)[0] || st.summary;
  const wa = '\u26A1 ' + st.title + '\n\n' + desc + '\n\nRead the full guide: ' + url;
  let tg = '\u26A1 *' + st.title + '*\n\n' + desc + '\n\nRead the full guide: ' + url;
  return { wa, tg, url };
}

/* ---------- validation ---------- */
function validate(st){
  const missing = [];
  if (!st.title) missing.push('Title');
  if (!st.slug) missing.push('Slug');
  if (!st.summary) missing.push('Summary');
  if (!st.lead) missing.push('Lead paragraph');
  if (!st.body.trim()) missing.push('Article body');
  if (st.govt && !st.mlTitle) missing.push('Malayalam heading');
  if (st.govt && !st.mlBody.trim()) missing.push('Malayalam text');
  if (!st.links.length) missing.push('At least one official link (the sources line needs it)');
  if (!iconFile) missing.push('Official image (used for the share preview and both posters)');
  if (iconFile && /\.svg$/i.test(iconFile.name)) missing.push('A PNG, JPG or WebP image (SVG does not work in a share preview)');
  if (st.tested && !st.testedNote) missing.push('What was tested (one line, for the Tested by AiCoN note)');
  const dash = dashField(st);
  if (dash) missing.push('No en dash or em dash, found in: ' + dash);
  return missing;
}

/* The posters draw three quick facts, so Publish needs them even though Preview does not:
   a writer should be able to read the article back before filling them in. */
function factGaps(st){
  const gaps = [];
  if ((st.facts || []).length < 3) gaps.push('Three quick facts (both posters draw three, and at least one has to carry a number)');
  else if (!st.facts.some(f => /[0-9\u0D66-\u0D6F]/.test(f))) gaps.push('A number in one quick fact (a date, amount, percentage or count)');
  return gaps;
}

/* ---------- preview ---------- */
let lastArticle = '';
function showPreview(){
  const st = formState();
  const missing = validate(st);
  if (missing.length) { alert('Missing: ' + missing.join(', ')); return; }
  lastArticle = buildArticle(st);
  let html = lastArticle
    .replace(/\.\.\/assets\//g, SITE_BASE + 'assets/')
    .replace(/href="index\.html"/g, 'href="' + SITE_BASE + 'posts/index.html"')
    .replace(/href="\.\.\/index\.html/g, 'href="' + SITE_BASE + 'index.html');
  if (iconURL) {
    const icon = iconPath(st);
    html = html.replace(SITE_BASE + icon, iconURL).replace('../' + icon, iconURL);
  }
  $('preview-frame').srcdoc = html;
  switchTab('tab-preview');
}


/* ---------- duplicate check: port of the site's scripts/check_duplicate.py ---------- */
let postsCache = null;

function normTitle(x){ return String(x).toLowerCase().replace(/[^a-z0-9\u0d00-\u0d7f]+/g,' ').trim(); }

const DUP_STOP = new Set(('a an the and or of for to in on at by with from is are was were be been this that these those ' +
  'your you our we it its as into about after before how what why when where who which not no if so also ' +
  'new free guide 2026 2027 india indian kerala online apply applications application form last date ' +
  'close closes closing open opens entry entries enter register registration rs check checked here full ' +
  'details official page site read more all can will may must').split(' '));

const HOUSE = ['icon4tech.blogspot.com', 't.me/aiconictalks', 't.me/AiCoN4tech', 'whatsapp.com/channel',
  'github.com/aicon-hub', 'fonts.g', 'googletagmanager', 'googletagservices', 'google-analytics',
  'youtube.com/@iirsoutreachdehradun'];

function dupTokens(t){
  return new Set((String(t).toLowerCase().match(/[a-z0-9]+/g) || []).filter(w => w.length > 2 && !DUP_STOP.has(w)));
}
function jaccard(a, b){
  const A = dupTokens(a), B = dupTokens(b);
  if (!A.size && !B.size) return 0;
  let n = 0; A.forEach(w => { if (B.has(w)) n++; });
  return n / (A.size + B.size - n);
}
function normUrl(u){
  try { return String(u).split('#')[0].replace(/\/$/, ''); } catch (e) { return ''; }
}
function externalUrls(html){
  const body = (html.match(/<article\b[\s\S]*?<\/article>/) || [html])[0];
  const out = new Set();
  for (const m of body.matchAll(/href="(https?:\/\/[^"]+)"/g)) {
    const u = normUrl(m[1]);
    if (!u) continue;
    let host = '';
    try { host = new URL(u).hostname.toLowerCase(); } catch (e) { continue; }
    if (host.includes('aicon-hub.github.io') || HOUSE.some(h => u.includes(h) || host.includes(h))) continue;
    out.add(u);
  }
  return out;
}

async function livePosts(){
  if (postsCache) return postsCache;
  const r = await fetch(SITE_BASE + 'posts/index.html', { cache: 'no-store' });
  if (!r.ok) throw new Error('the posts list returned ' + r.status);
  const t = await r.text();
  postsCache = [...t.matchAll(/<article\b[^>]*class="guide-card"[^>]*>[\s\S]*?<\/article>/g)].map(m => {
    const h = m[0];
    const title = ((h.match(/<h3><a[^>]*>([\s\S]*?)<\/a>/) || [])[1] || '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim();
    const href = ((h.match(/<h3><a[^>]*href="([^"]+)"/) || [])[1] || '');
    const tag = ((h.match(/<span[^>]*class="tag"[^>]*>([\s\S]*?)<\/span>/) || [])[1] || '').trim();
    const date = ((h.match(/<small>([^<]+)<\/small>/) || [])[1] || '').trim();
    const url = href.startsWith('http') ? href : SITE_BASE + 'posts/' + href.replace(/^\.\.\/posts\//, '');
    return { title: title, url: url, tag: tag, date: date };
  });
  return postsCache;
}

/* Stops on: same slug, same title, title token overlap >= 0.6, or a shared official page with
   title overlap >= 0.3. The official-page test reads the closest dozen posts, not all 800. */
async function findDuplicates(st){
  const out = [], seen = new Set();
  const push = d => { if (!seen.has(d.url)) { seen.add(d.url); out.push(d); } };
  const cand = new Set((st.links || []).map(l => normUrl(l.url)).filter(Boolean));
  let posts = [];
  try { posts = await livePosts(); }
  catch (e) { return [{ title: 'Could not read the live posts list', url: SITE_BASE + 'posts/index.html', tag: '', date: '', reason: e.message }]; }

  const near = [];
  for (const p of posts) {
    const pslug = (p.url.match(/\/posts\/([^/]+)\.html$/) || [])[1] || '';
    if (pslug && pslug === st.slug) { push(Object.assign({ reason: 'Same file name (slug)' }, p)); continue; }
    if (normTitle(p.title) === normTitle(st.title)) { push(Object.assign({ reason: 'Same title' }, p)); continue; }
    const j = jaccard(st.title, p.title);
    if (j >= 0.6) push(Object.assign({ reason: 'Title overlap ' + j.toFixed(2) }, p));
    else if (j >= 0.3) near.push({ p: p, j: j });
  }

  // Official page cited by an existing post: GitHub code search over the posts folder.
  // This is the same test as check_duplicate.py's shared-URL rule, without downloading 800 posts.
  for (const u of [...cand].slice(0, 4)) {
    try {
      const res = await gh('/search/code?per_page=10&q=' + encodeURIComponent('"' + u + '" repo:' + repoName()));
      const items = (res.items || []).filter(i => /^posts\/[^/]+\.html$/.test(i.path) && !/(index|article-template)\.html$/.test(i.path));
      if (!items.length || items.length > 3) continue;
      for (const it of items) {
        const slug = it.path.replace(/^posts\//, '').replace(/\.html$/, '');
        const known = posts.find(p => p.url.indexOf('/posts/' + slug + '.html') !== -1) || { title: it.path, url: SITE_BASE + it.path, tag: '', date: '' };
        push(Object.assign({ reason: 'Same official page: ' + u }, known));
      }
    } catch (e) { /* search unavailable or rate limited: the title checks below still run */ }
  }

  near.sort((a, b) => b.j - a.j);
  await Promise.all(near.slice(0, 12).map(async item => {
    try {
      const r = await fetch(item.p.url, { cache: 'no-store' });
      if (!r.ok) return;
      const shared = [...externalUrls(await r.text())].filter(u => cand.has(u));
      if (shared.length) push(Object.assign({ reason: 'Same official page: ' + shared.slice(0, 2).join(', ') + ' (title overlap ' + item.j.toFixed(2) + ')' }, item.p));
    } catch (e) { /* a post that will not load cannot be compared */ }
  }));

  try {
    const r = await fetch(SITE_BASE + 'posts/' + st.slug + '.html', { method: 'HEAD', cache: 'no-store' });
    if (r.ok) push({ title: 'posts/' + st.slug + '.html', url: SITE_BASE + 'posts/' + st.slug + '.html', tag: '', date: '', reason: 'A page already exists at this address' });
  } catch (e) { /* offline: the posts list check above already reported it */ }
  return out;
}

function renderDupBlock(list){
  const box = $('dup-block');
  if (!box) return;
  if (!list.length) { box.hidden = true; box.innerHTML = ''; $('btn-publish').disabled = false; return; }
  box.hidden = false;
  box.innerHTML = '<div class="dupwarn"><h3>Possible duplicate</h3>' +
    '<p class="hint">AiCoN keeps one page per scheme and updates it. The site already has ' + (list.length === 1 ? 'this' : 'these') + ':</p>' +
    '<ul>' + list.slice(0, 8).map(d =>
      '<li><a href="' + escAttr(d.url) + '" target="_blank" rel="noopener">' + esc(d.title) + '</a>' +
      '<small>' + esc(d.reason) + (d.tag ? ' &middot; ' + esc(d.tag) : '') + (d.date ? ' &middot; ' + esc(d.date) : '') + '</small></li>').join('') +
    '</ul>' +
    '<p class="hint">Update the existing page instead, or change this title and file name if it really is a different post.</p>' +
    '<label class="chk"><input type="checkbox" id="dup-ok"/> <span>I checked these. This is a new post, publish it anyway.</span></label></div>';
  $('btn-publish').disabled = true;
  const ok = $('dup-ok');
  if (ok) ok.addEventListener('change', () => { $('btn-publish').disabled = !ok.checked; });
}

/* ---------- en dash / em dash, which the site's publishing check rejects ---------- */
function dashField(st){
  const fields = [['Title', st.title], ['Summary', st.summary], ['Lead paragraph', st.lead],
    ['Article body', st.body], ['Malayalam heading', st.mlTitle], ['Malayalam text', st.mlBody],
    ['Deadline label', st.deadlineLabel]].concat((st.facts || []).map((f, i) => ['Quick fact ' + (i + 1), f]))
    .concat((st.links || []).map((l, i) => ['Link ' + (i + 1), l.label + ' ' + l.url]));
  for (const f of fields) if (/[\u2013\u2014]/.test(String(f[1] || ''))) return f[0];
  return null;
}

/* ---------- posters: 1080x1080 and 1080x1920 ---------- */
function loadImage(src){
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
}
function wrapLines(ctx, text, maxW){
  const words = String(text).split(/\s+/);
  const lines = []; let line = '';
  for (const w of words) {
    const t = line ? line + ' ' + w : w;
    if (ctx.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t;
  }
  if (line) lines.push(line);
  return lines;
}
function drawBrand(x, logo, px, py, size){
  if (logo) { try { x.drawImage(logo, px, py, size, size); } catch (e) {} }
  x.fillStyle = '#16100c';
  x.textAlign = 'left'; x.textBaseline = 'middle';
  x.font = '700 ' + Math.round(size * 0.72) + 'px Comfortaa, Poppins, sans-serif';
  x.fillText('AiCoN', px + size + Math.round(size * 0.3), py + size * 0.52);
  x.textBaseline = 'top';
}
async function makePoster(st, w, h, imgSrc){
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d');
  const tall = h > w;
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, w, h);
  x.fillStyle = '#ff6b2c';
  x.fillRect(0, 0, w, Math.round(h * 0.014));
  x.fillRect(0, h - Math.round(h * 0.014), w, Math.round(h * 0.014));

  const pad = Math.round(w * 0.08);
  const boxW = w - pad * 2;
  const facts = (st.facts || []).slice(0, 3);
  const dSize = Math.round(w * (tall ? 0.030 : 0.026));
  const logoSize = Math.round(w * (tall ? 0.062 : 0.055));

  /* footer text, bottom up: logo row, Malayalam disclaimer, English disclaimer, source line */
  const srcLine = 'Source: ' + (st.source || (st.links[0] ? st.links[0].label : 'AiCoN')) + '. Checked ' + fmtDate(st.date) + '.';
  const discLine = st.govt ? 'Explainer by AiCoN - not a government publication.' : 'Verified by AiCoN.';
  const footerLines = [{ t: discLine, font: '600 ' + dSize + 'px Inter, sans-serif', c: '#6a6a6a' }];
  if (st.govt) footerLines.push({ t: ML_DISCLAIMER_LINE, font: '600 ' + dSize + 'px "Noto Sans Malayalam", Inter, sans-serif', c: '#6a6a6a' });
  footerLines.push({ t: srcLine, font: '500 ' + Math.round(dSize * 0.95) + 'px Inter, sans-serif', c: '#8a8a8a' });

  const bottomPad = Math.round(h * 0.040);
  const rowGap = Math.round(dSize * 1.5);
  const wrapped = footerLines.map(f => { x.font = f.font; return { lines: wrapLines(x, f.t, boxW), font: f.font, c: f.c }; });
  const footerRowCount = wrapped.reduce((n, r) => n + r.lines.length, 0);
  const footerHeight = bottomPad + logoSize + Math.round(h * 0.024) + footerRowCount * rowGap + Math.round(h * 0.020);
  const footerTop = h - footerHeight;

  /* content: image, title, three facts, sized to fill down to the footer */
  const fSize = Math.round(w * (tall ? 0.040 : 0.034));
  const tMax = Math.round(w * (tall ? 0.074 : 0.062));
  const tMin = Math.round(w * (tall ? 0.050 : 0.040));
  const gapTop = Math.round(h * 0.026), gapMid = Math.round(h * 0.020), gapFact = Math.round(h * 0.011);
  const topPad = Math.round(h * 0.062);
  const minImg = Math.round(h * (tall ? 0.30 : 0.22));
  let tSize = tMax, titleLines = [], titleH = 0, factsH = 0;
  const measure = () => {
    x.font = '700 ' + tSize + 'px Comfortaa, Poppins, sans-serif';
    titleLines = wrapLines(x, st.title, boxW);
    titleH = titleLines.length * Math.round(tSize * 1.2);
    x.font = '500 ' + fSize + 'px Inter, sans-serif';
    factsH = 0;
    for (const f of facts) factsH += wrapLines(x, f, boxW - Math.round(w * 0.05)).length * Math.round(fSize * 1.3);
  };
  for (;;) {
    measure();
    const room = footerTop - topPad - titleH - factsH - gapTop - gapMid - facts.length * gapFact;
    if (room >= minImg || tSize <= tMin) break;
    tSize -= Math.round(w * 0.004);
  }
  measure();
  const imgH = Math.max(minImg, footerTop - topPad - titleH - factsH - gapTop - gapMid - facts.length * gapFact);

  let y = topPad;
  try {
    const img = await loadImage(imgSrc);
    const scale = Math.min(boxW / img.width, imgH / img.height);
    const dw = Math.round(img.width * scale), dh = Math.round(img.height * scale);
    x.drawImage(img, pad + Math.round((boxW - dw) / 2), y + Math.round((imgH - dh) / 2), dw, dh);
  } catch (e) {}
  y += imgH + gapTop;

  x.textAlign = 'left'; x.textBaseline = 'top';
  x.fillStyle = '#16100c';
  x.font = '700 ' + tSize + 'px Comfortaa, Poppins, sans-serif';
  for (const line of titleLines) {
    if (y + Math.round(tSize * 1.2) > footerTop) break;
    x.fillText(line, pad, y);
    y += Math.round(tSize * 1.2);
  }

  y += gapMid;
  for (const f of facts) {
    x.font = '500 ' + fSize + 'px Inter, sans-serif';
    const lines = wrapLines(x, f, boxW - Math.round(w * 0.05));
    const step = Math.round(fSize * 1.3);
    if (y + lines.length * step > footerTop) break;
    x.fillStyle = '#ff6b2c'; x.fillText('\u2022', pad, y);
    x.fillStyle = '#2b2b2b';
    lines.forEach((line, k) => x.fillText(line, pad + Math.round(w * 0.05), y + k * step));
    y += lines.length * step + gapFact;
  }

  /* footer */
  const flat = [];
  for (const r of wrapped) for (const line of r.lines) flat.push({ t: line, font: r.font, c: r.c });
  let ly = h - bottomPad - logoSize - Math.round(h * 0.024);
  for (let i = flat.length - 1; i >= 0; i--) {
    ly -= rowGap;
    x.font = flat[i].font;
    x.fillStyle = flat[i].c;
    x.fillText(flat[i].t, pad, ly);
  }
  let logo = null;
  try { logo = await loadImage('icon.svg'); } catch (e) { logo = null; }
  const logoY = h - bottomPad - logoSize;
  drawBrand(x, logo, pad, logoY, logoSize);
  x.textAlign = 'right'; x.textBaseline = 'middle';
  x.fillStyle = '#ff6b2c';
  x.font = '600 ' + Math.round(dSize * 0.95) + 'px Inter, sans-serif';
  x.fillText('aicon-hub.github.io', w - pad, logoY + logoSize * 0.52);
  x.textAlign = 'left'; x.textBaseline = 'top';

  return c.toDataURL('image/png').split(',')[1];
}

/* ---------- publish ---------- */
function logTo(el, msg){
  el.hidden = false;
  el.textContent += msg + '\n';
  el.scrollTop = el.scrollHeight;
}

async function doPublish(){
  const st = formState();
  const missing = validate(st).concat(factGaps(st));
  if (missing.length) { alert('Missing: ' + missing.join(', ')); return; }
  const log = m => logTo($('publish-log'), m);
  $('publish-log').textContent = ''; $('publish-log').hidden = true;
  $('publish-result').innerHTML = '';
  $('btn-publish').disabled = true;
  try {
    if (!lastArticle) lastArticle = buildArticle(st);
    const card = buildCard(st);

    const dups = await findDuplicates(st);
    if (dups.length && !($('dup-ok') && $('dup-ok').checked)) {
      renderDupBlock(dups);
      log('Stopped. ' + dups.length + ' existing post(s) match this one, so nothing was published.');
      $('btn-publish').disabled = false;
      return;
    }

    log('Checking for an existing post with this slug...');
    let exists = false;
    try { await gh('/repos/' + repoName() + '/contents/posts/' + st.slug + '.html'); exists = true; } catch(e){ if (e.status !== 404) throw e; }
    if (exists && !confirm('posts/' + st.slug + '.html already exists. Overwrite it and add a new card?')) {
      $('btn-publish').disabled = false; log('Cancelled.'); return;
    }

    const dash = dashField(st);
    if (dash) { log('Stopped: ' + dash + ' contains an en dash or em dash. The site check rejects both; use a hyphen.'); $('btn-publish').disabled = false; return; }

    log('Fetching posts/index.html...');
    const idxFile = await gh('/repos/' + repoName() + '/contents/posts/index.html');
    const idx = b64decodeText(idxFile.content);
    const newIdx = replaceOrInsertCard(idx, card, st.slug);

    const files = [
      { path: 'posts/' + st.slug + '.html', text: lastArticle },
      { path: 'posts/index.html', text: newIdx },
    ];
    if (iconFile) {
      const p = iconPath(st);
      log('Reading image ' + iconFile.name + '...');
      files.push({ path: p, b64: await readFileB64(iconFile) });
      log('Drawing the 1080x1080 and 1080x1920 posters...');
      const src = iconURL || (await readFileDataURL(iconFile));
      files.push({ path: posterPath(st, 'square'), b64: await makePoster(st, 1080, 1080, src) });
      files.push({ path: posterPath(st, 'tall'), b64: await makePoster(st, 1080, 1920, src) });
    }

    const commit = await commitFiles(files, 'New post: ' + st.title, log);
    postsCache = null; /* the live posts list changed, so the next duplicate check must re-read it */
    const cap = captions(st);
    const commitUrl = 'https://github.com/' + repoName() + '/commit/' + commit.sha;

    $('publish-result').innerHTML =
      '<div class="result-box"><h3>Published</h3>' +
      '<p class="hint">The site rebuilds in about a minute, then the post is live.</p>' +
      '<p><a href="' + cap.url + '" target="_blank" rel="noopener">' + cap.url + '</a><br/>' +
      '<a href="' + commitUrl + '" target="_blank" rel="noopener">View commit</a></p>' +
      '<h3 style="margin-top:14px">Posters</h3>' +
      '<p class="hint">1080x1080 for WhatsApp, 1080x1920 for status. They go live with the site build.</p>' +
      '<p><a href="' + SITE_BASE + posterPath(st, 'square') + '" target="_blank" rel="noopener">Square poster</a> &middot; ' +
      '<a href="' + SITE_BASE + posterPath(st, 'tall') + '" target="_blank" rel="noopener">Tall poster</a></p>' +
      '<h3 style="margin-top:14px">WhatsApp caption</h3>' +
      '<textarea rows="4" id="cap-wa" readonly></textarea>' +
      '<button class="copybtn" data-copy="cap-wa" type="button">Copy WhatsApp caption</button>' +
      '<h3 style="margin-top:14px">Telegram post</h3>' +
      '<textarea rows="4" id="cap-tg" readonly></textarea>' +
      '<div class="btnrow"><button class="copybtn" data-copy="cap-tg" type="button">Copy Telegram text</button>' +
      '<button class="copybtn" id="btn-tg-send" type="button">Send to Telegram</button></div>' +
      '<p class="hint" id="tg-status"></p></div>';
    $('cap-wa').value = cap.wa;
    $('cap-tg').value = cap.tg;
    $('btn-tg-send').addEventListener('click', () => sendTelegram(cap, iconPath(st)));
    log('Done.');
  } catch (e) {
    log('ERROR: ' + e.message);
    if (e.status === 403 || e.status === 404) log('Check the token in Setup: it needs Contents: Read and write on ' + repoName() + '.');
  }
  $('btn-publish').disabled = false;
}

async function sendTelegram(cap, icon){
  const status = $('tg-status');
  status.textContent = 'Asking the site repo to publish to Telegram...';
  try {
    const iconAbs = icon ? SITE_BASE + icon : '';
    await gh('/repos/' + repoName() + '/actions/workflows/telegram.yml/dispatches', {
      method: 'POST',
      body: JSON.stringify({
        ref: 'main',
        inputs: {
          mode: 'publish',
          post_id: 'admin-' + Date.now(),
          text: cap.tg,
          photo_url: iconAbs,
          article_url: cap.url,
        },
      }),
    });
    status.textContent = 'Telegram publish requested. The bot posts within about a minute.';
  } catch (e) {
    status.textContent = 'Could not trigger Telegram (' + e.message + '). The token needs Actions: Read and write, or copy the text and post manually.';
  }
}

/* ---------- assets tab ---------- */
let assetFiles = [];
function renderAssetList(){
  const ul = $('a-list');
  ul.innerHTML = '';
  assetFiles.forEach((f, i) => {
    const li = document.createElement('li');
    const img = document.createElement('img');
    img.src = URL.createObjectURL(f.file);
    const inp = document.createElement('input');
    inp.value = f.name;
    inp.addEventListener('input', () => { f.name = inp.value; });
    const rm = document.createElement('button');
    rm.className = 'rm'; rm.type = 'button'; rm.textContent = '\u00D7';
    rm.addEventListener('click', () => { assetFiles.splice(i,1); renderAssetList(); });
    li.append(img, inp, rm);
    ul.appendChild(li);
  });
}
async function pushAssets(){
  const log = m => logTo($('assets-log'), m);
  $('assets-log').textContent = ''; $('assets-log').hidden = true;
  if (!assetFiles.length) { alert('Pick at least one file.'); return; }
  let folder = $('a-folder').value;
  if (folder === 'custom') folder = $('a-custom').value.trim();
  if (folder && !folder.endsWith('/')) folder += '/';
  $('btn-assets-push').disabled = true;
  try {
    const files = [];
    for (const f of assetFiles) {
      log('Reading ' + f.file.name + '...');
      files.push({ path: folder + f.name, b64: await readFileB64(f.file) });
    }
    const existing = [];
    for (const f of files) {
      try { await gh('/repos/' + repoName() + '/contents/' + f.path); existing.push(f.path); }
      catch (e) { if (e.status !== 404) throw e; }
    }
    if (existing.length && !confirm('These files already exist and will be replaced:\n' + existing.join('\n') + '\n\nReplace them?')) {
      log('Cancelled. Nothing was pushed.'); $('btn-assets-push').disabled = false; return;
    }
    const commit = await commitFiles(files, 'Assets: ' + files.map(f => f.path.split('/').pop()).join(', '), log);
    log('Live after the next site rebuild.');
    log('Commit: https://github.com/' + repoName() + '/commit/' + commit.sha);
    assetFiles = []; renderAssetList(); $('a-files').value = '';
  } catch (e) {
    log('ERROR: ' + e.message);
  }
  $('btn-assets-push').disabled = false;
}

/* ---------- posts tab ---------- */
async function loadPosts(){
  const ul = $('posts-list');
  ul.innerHTML = '<li class="hint">Loading...</li>';
  try {
    const r = await fetch(SITE_BASE + 'posts/index.html');
    const t = await r.text();
    const cards = [...t.matchAll(/<article\b[^>]*class="guide-card"[^>]*>[\s\S]*?<\/article>/g)].slice(0, 12);
    ul.innerHTML = '';
    for (const c of cards) {
      const h = c[0];
      const title = (h.match(/<h3><a[^>]*>([\s\S]*?)<\/a>/) || [])[1] || '';
      const href = (h.match(/<h3><a[^>]*href="([^"]+)"/) || [])[1] || '';
      const tag = (h.match(/<span[^>]*class="tag"[^>]*>([\s\S]*?)<\/span>/) || [])[1] || '';
      const date = (h.match(/<small>([^<]+)<\/small>/) || [])[1] || '';
      const url = href.startsWith('http') ? href : SITE_BASE + 'posts/' + href.replace(/^\.\.\/posts\//,'');
      const li = document.createElement('li');
      li.innerHTML = '<a href="' + escAttr(url) + '" target="_blank" rel="noopener">' + esc(title) + '</a>' +
        '<small><span class="ptag">' + esc(tag) + '</span> &middot; ' + esc(date) + '</small>';
      ul.appendChild(li);
    }
    if (!ul.children.length) ul.innerHTML = '<li class="hint">No posts found.</li>';
  } catch (e) {
    ul.innerHTML = '<li class="hint">Could not load: ' + esc(e.message) + '</li>';
  }
}

/* ---------- settings tab ---------- */
async function testConnection(){
  const log = m => logTo($('settings-log'), m);
  $('settings-log').textContent = ''; $('settings-log').hidden = true;
  saveSettings({ token: $('s-token').value, repo: $('s-repo').value });
  setConn('', 'checking...');
  try {
    const u = await gh('/user');
    log('Signed in as: ' + u.login);
    const r = await gh('/repos/' + repoName());
    log('Repo OK: ' + r.full_name + ' (' + (r.private ? 'private' : 'public') + ')');
    setConn('ok', u.login);
  } catch (e) {
    log('ERROR: ' + e.message);
    setConn('err', 'failed');
  }
}

/* ---------- tabs ---------- */
function switchTab(id){
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.id === id));
  document.querySelectorAll('.tabbar button').forEach(b => b.classList.toggle('active', b.dataset.tab === id));
  window.scrollTo(0, 0);
  if (id === 'tab-posts') loadPosts();
  if (id === 'tab-publish') renderPublishSummary();
}

function renderPublishSummary(){
  const st = formState();
  const files = ['posts/' + (st.slug || '...') + '.html', 'posts/index.html (new card on top)'];
  const icon = iconPath(st);
  if (icon) files.push(icon);
  $('publish-summary').innerHTML =
    '<div class="pills"><span class="pill">Type: <b>' + esc(TYPES[st.type].label) + '</b></span>' +
    '<span class="pill">Tag: <b>' + esc(st.chip) + '</b></span>' +
    '<span class="pill">Date: <b>' + esc(fmtDate(st.date)) + '</b></span></div>' +
    '<p><b>' + esc(st.title || '(no title yet)') + '</b></p>' +
    '<p class="hint">' + esc(st.summary || '') + '</p>' +
    '<p class="hint">One commit with ' + files.length + ' file(s):<br/>' + files.map(esc).join('<br/>') + '</p>';
  const box = $('dup-block');
  if (box) { box.hidden = true; box.innerHTML = ''; }
  if (st.title && st.slug) findDuplicates(st).then(renderDupBlock).catch(() => {});
}

/* ---------- draft autosave ---------- */
const DRAFT_FIELDS = ['f-type','f-chip','f-cat','f-date','f-slug','f-title','f-summary','f-lead','f-facts','f-body','f-deadline','f-deadline-label','f-links','f-tested','f-tested-note','f-govt','f-ml-title','f-ml-body','f-source'];
function saveDraft(){
  const d = {};
  for (const id of DRAFT_FIELDS) {
    const el = $(id);
    d[id] = el.type === 'checkbox' ? el.checked : el.value;
  }
  for (const f of Object.values(EXTRA_FIELDS).flat()) {
    const el = $('x-' + f.id);
    if (el) d['x-' + f.id] = el.value;
  }
  localStorage.setItem(LS_DRAFT, JSON.stringify(d));
}
function loadDraft(){
  let d;
  try { d = JSON.parse(localStorage.getItem(LS_DRAFT)) || {}; } catch(e){ return; }
  if (d['f-type']) $('f-type').value = d['f-type'];
  renderExtra();
  for (const id of DRAFT_FIELDS) {
    if (d[id] === undefined || id === 'f-type') continue;
    const el = $(id);
    if (el.type === 'checkbox') el.checked = !!d[id]; else el.value = d[id];
  }
  for (const k of Object.keys(d)) {
    if (k.startsWith('x-') && $(k)) $(k).value = d[k];
  }
}

/* ---------- init ---------- */
function init(){
  fillSelect($('f-type'), Object.entries(TYPES).map(([k,v]) => [k, v.label]), true);
  fillSelect($('f-cat'), CATS);
  $('f-date').value = todayISO();

  $('f-type').addEventListener('change', () => {
    const t = TYPES[$('f-type').value];
    $('f-chip').value = t.chip;
    $('f-cat').value = t.cat;
    if ($('f-type').value === 'govt') { $('f-govt').checked = true; $('govt-extra').hidden = false; }
    renderExtra(); saveDraft();
  });

  $('f-govt').addEventListener('change', () => {
    $('govt-extra').hidden = !$('f-govt').checked;
    saveDraft();
  });

  $('f-tested').addEventListener('change', () => {
    $('tested-wrap').hidden = !$('f-tested').checked;
    saveDraft();
  });
  $('f-type').value = 'ai';
  $('f-chip').value = TYPES.ai.chip;
  $('f-cat').value = TYPES.ai.cat;
  renderExtra();

  $('f-title').addEventListener('input', () => {
    if (!$('f-slug').dataset.touched) $('f-slug').value = slugify($('f-title').value) + '-guide';
  });
  $('f-slug').addEventListener('input', () => { $('f-slug').dataset.touched = '1'; });

  $('f-icon').addEventListener('change', () => {
    iconFile = $('f-icon').files[0] || null;
    if (iconURL) URL.revokeObjectURL(iconURL);
    iconURL = iconFile ? URL.createObjectURL(iconFile) : null;
    $('icon-preview').innerHTML = iconURL ? '<img src="' + iconURL + '" alt="icon preview"/>' : '';
  });

  $('btn-preview').addEventListener('click', showPreview);
  $('btn-back-edit').addEventListener('click', () => switchTab('tab-new'));
  $('btn-to-publish').addEventListener('click', () => switchTab('tab-publish'));
  $('btn-pub-back').addEventListener('click', () => switchTab('tab-new'));
  $('btn-publish').addEventListener('click', doPublish);
  $('btn-clear').addEventListener('click', () => {
    if (!confirm('Clear the whole form?')) return;
    localStorage.removeItem(LS_DRAFT);
    for (const id of DRAFT_FIELDS) {
      const el = $(id);
      if (el.type === 'checkbox') el.checked = false; else el.value = '';
    }
    $('f-date').value = todayISO();
    iconFile = null; $('icon-preview').innerHTML = ''; $('f-icon').value = '';
    lastArticle = '';
  });

  document.querySelectorAll('.tabbar button').forEach(b =>
    b.addEventListener('click', () => switchTab(b.dataset.tab)));

  $('a-folder').addEventListener('change', () => {
    $('a-custom-wrap').hidden = $('a-folder').value !== 'custom';
  });
  $('a-files').addEventListener('change', () => {
    for (const f of $('a-files').files) assetFiles.push({ file: f, name: f.name });
    renderAssetList();
  });
  $('btn-assets-push').addEventListener('click', pushAssets);

  $('btn-test').addEventListener('click', testConnection);
  $('btn-save').addEventListener('click', () => {
    saveSettings({ token: $('s-token').value, repo: $('s-repo').value });
    setConn('', 'saved, test it');
  });
  $('btn-forget').addEventListener('click', () => {
    saveSettings({ token: '' });
    $('s-token').value = '';
    setConn('', 'not connected');
  });

  document.addEventListener('click', e => {
    const b = e.target.closest('[data-copy]');
    if (!b) return;
    const el = $(b.dataset.copy);
    el.select();
    navigator.clipboard.writeText(el.value).then(() => { b.textContent = 'Copied'; setTimeout(() => b.textContent = b.textContent.replace('Copied','Copy'), 1500); });
  });

  const s = settings();
  if (s.token) { $('s-token').value = s.token; setConn('', 'saved, test it'); }
  if (s.repo) $('s-repo').value = s.repo;

  loadDraft();
  $('govt-extra').hidden = !$('f-govt').checked;
  $('tested-wrap').hidden = !$('f-tested').checked;
  document.querySelectorAll('#tab-new input, #tab-new textarea, #tab-new select').forEach(el =>
    el.addEventListener('input', saveDraft));

  if (matchMedia('(prefers-color-scheme: light)').matches) document.documentElement.dataset.theme = 'light';
}
document.addEventListener('DOMContentLoaded', init);
