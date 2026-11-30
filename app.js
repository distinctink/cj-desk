/* C.J. desk. Daren's phone app for buyer-message drafts: approve, edit and send, or reject.
   Talks to the ai-brain only through public.cj_* RPCs, which require an ops ADMIN login.
   Nothing is sent from here: approving marks the reply approved, and the Studio sender
   (cj.py send, every 2 minutes) sends only replies approved this way. */
(function () {
  'use strict';
  var SB = 'https://gmzfqxxgarwtlwxltlzc.supabase.co';
  var KEY = 'sb_publishable_JuEByx7GnUlNr5sQA9UN2w_Rvf4CUI9';
  var DOMAIN = 'ops.distinct.ink';
  var SKEY = 'cj_session';
  var VAPID = 'BGl2nYKhu7qpGstKHrGGHv5NZ5TI7wVPlbrYVAs5hWrT9bJsKqEG5b4AgHMZCJQjx844Mzt12vScr07_fyNcFsk';
  var app = document.getElementById('app');
  var timer = null, data = null, editing = {}, busy = {};
  var mail = null, mEdit = {}, tab = localStorage.getItem('cj_tab') || 'cust', group = localStorage.getItem('cj_group') || 'topic';
  if (group === 'inbox') group = 'newest';
  if (tab === 'mail') tab = 'combined';

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function ago(t) {
    if (!t) return ''; var m = Math.round((Date.now() - new Date(t).getTime()) / 60000);
    if (m < 1) return 'just now'; if (m < 60) return m + ' min ago'; var h = Math.round(m / 60);
    if (h < 24) return h + ' h ago'; return Math.round(h / 24) + ' d ago';
  }
  async function http(path, body, auth) {
    var h = { apikey: KEY, 'Content-Type': 'application/json' };
    if (auth) h.Authorization = 'Bearer ' + auth;
    var r = await fetch(SB + path, { method: 'POST', headers: h, body: JSON.stringify(body || {}) });
    var txt = await r.text(), d = null; try { d = txt ? JSON.parse(txt) : null; } catch (e) { d = txt; }
    if (!r.ok) { var e2 = new Error((d && (d.message || d.error_description || d.msg || d.error)) || ('Error ' + r.status)); e2.status = r.status; throw e2; }
    return d;
  }
  function session() { try { return JSON.parse(localStorage.getItem(SKEY)); } catch (e) { return null; } }
  function saveSession(s) { s.expires_at_ms = Date.now() + (s.expires_in - 60) * 1000; localStorage.setItem(SKEY, JSON.stringify(s)); }
  async function token() {
    var s = session(); if (!s) return null;
    if (Date.now() < s.expires_at_ms) return s.access_token;
    try { var n = await http('/auth/v1/token?grant_type=refresh_token', { refresh_token: s.refresh_token }); saveSession(n); return n.access_token; }
    catch (e) { localStorage.removeItem(SKEY); return null; }
  }
  async function rpc(name, args) {
    var t = await token(); if (!t) { showLogin(); throw new Error('Signed out'); }
    try { return await http('/rest/v1/rpc/' + name, args || {}, t); }
    catch (e) { if (e.status === 401) { localStorage.removeItem(SKEY); showLogin(); } throw e; }
  }

  function showLogin(msg) {
    clearInterval(timer);
    app.innerHTML = '<div class="login"><div class="who" style="margin-bottom:22px"><div class="av">CJ</div><div><div class="title">C.J.</div>' +
      '<div class="small muted"><span class="wm">distinct<span class="d">.</span><span class="i">ink</span></span> buyer messages</div></div></div>' +
      '<form id="lf"><label for="u">Username</label><input id="u" autocomplete="username" autocapitalize="none" spellcheck="false" required>' +
      '<label for="p">Password</label><input id="p" type="password" autocomplete="current-password" required>' +
      '<div class="err" id="le">' + esc(msg || '') + '</div><button class="go" style="width:100%" type="submit">Sign in</button></form>' +
      '<p class="small muted" style="margin-top:16px">Same login as the operations dashboard. Admins only.</p></div>';
    document.getElementById('lf').onsubmit = async function (ev) {
      ev.preventDefault();
      var u = document.getElementById('u').value.trim().toLowerCase(), p = document.getElementById('p').value;
      try {
        var s = await http('/auth/v1/token?grant_type=password', { email: u + '@' + DOMAIN, password: p });
        saveSession(s); start();
      } catch (e) { document.getElementById('le').textContent = e.status === 400 ? 'Wrong username or password' : e.message; }
    };
  }

  function factLines(f, m) {
    f = f || {}; var L = [];
    if (m.order_id) L.push('Order ' + m.order_id + (f.order_status ? ' · ' + f.order_status : '') + (f.purchase_date_human ? ' · bought ' + f.purchase_date_human : ''));
    else if (f.order) L.push(f.order);
    (f.items || []).slice(0, 3).forEach(function (i) { L.push((i.qty > 1 ? i.qty + ' × ' : '') + (i.title || i.sku)); });
    if (f.ship_at_human) L.push('Shipped ' + f.ship_at_human + (f.carrier ? ' · ' + f.carrier : ''));
    if (f.live_last_scan) L.push('Latest scan: ' + f.live_last_scan);
    else if (f.tracking_status) L.push('Tracking: ' + f.tracking_status);
    if (f.delivered_at_human) L.push('Delivered ' + f.delivered_at_human);
    if (f.refunds_recorded) L.push('A refund is already recorded on this order');
    if (f.prior_buyer_messages > 1) L.push(f.prior_buyer_messages + ' messages from this buyer about this order');
    if (f.live_tracking_error) L.push('Live tracking lookup failed');
    return L;
  }
  var CH = { amazon: 'Amazon', 'ebay-distinctink': 'eBay', 'ebay-tuftek': 'eBay Tuf-Tek', walmart: 'Walmart', 'shopify-form': 'Website form', email: 'Email' };
  function chName(c) { return CH[c] || c; }
  function skippedRow(r) {
    return '<div class="card" data-k="' + esc(r.msg_key) + '"><div class="row" style="justify-content:space-between"><span class="small">' + esc(chName(r.channel)) + ' · ' + esc(r.buyer || '') + '</span>' +
      '<span class="row" style="gap:6px"><button data-a="unskip" style="font-size:13px;padding:6px 10px">Draft it</button>' +
      '<button data-a="dismiss" style="font-size:13px;padding:6px 10px">Clear</button>' +
      '<button class="no" data-a="spam" style="font-size:13px;padding:6px 10px">Spam</button></span></div>' +
      '<p class="small" style="margin:6px 0 0">' + esc(r.subject || '') + '</p>' +
      '<p class="small muted" style="margin:4px 0 0">' + esc(r.buyer_text || '') + '</p>' + photos(r) +
      '<p class="note small" style="margin:6px 0 0">C.J.: ' + esc(r.cj_note || '') + '</p>' + didLine(r) + '<p class="status" data-s></p></div>';
  }
  function didLine(r) {
    var c = r.closeout, where = r.channel && r.channel.indexOf('ebay') === 0 ? 'eBay' : r.channel === 'amazon' ? 'Amazon' : 'Gmail';
    var t = 'Received ' + ago(r.received_at) + '. ';
    if (r.state === 'cj_skipped') t += 'Left unread so you can decide. Nothing sent.';
    else if (!c) t += 'Nothing sent. Marking it read in ' + where + '\u2026';
    else if (c.status === 'error') t += 'Nothing sent. Could not mark it read in ' + where + ': ' + (c.error || '');
    else if (c.status === 'waiting_seller_central') t += 'Nothing sent. Marked read in Gmail; marking No response needed in Seller Central\u2026';
    else if (c.status === 'needs_daren') t += 'Nothing sent. Mark it No response needed in Seller Central.';
    else t += 'Nothing sent. Marked read in ' + where + (c.ebay_read || c.gmail_read ? ' (' + (c.ebay_read || c.gmail_read) + ' message' + ((c.ebay_read || c.gmail_read) > 1 ? 's' : '') + ')' : '') + (r.channel === 'amazon' ? ' and marked No response needed in Amazon' : '') + '.';
    var bad = c && (c.status === 'error' || c.status === 'needs_daren');
    return '<p class="small" style="margin:6px 0 0;color:var(' + (bad ? '--red' : '--green') + ')">What C.J. did: ' + esc(t) + '</p>';
  }

  function feedback(m) {
    var f = m.feedback;
    if (!f) return '<div class="fb muted">Feedback: checking…</div>';
    if (f.status === 'left') {
      var r = String(f.rating || ''), bad = /Negative|^[12]\//.test(r), mid = /Neutral|^3\//.test(r);
      return '<div class="fb ' + (bad ? 'bad' : mid ? 'mid' : 'good') + '"><b>Already left feedback: ' + esc(r) + '</b>' +
        (f.at ? ' <span class="muted">· ' + esc(String(f.at).slice(0, 10)) + '</span>' : '') +
        (f.text ? '<div class="fbt">“' + esc(f.text) + '”</div>' : '') + '</div>';
    }
    if (f.status === 'none') return '<div class="fb none">No feedback yet <span class="muted">· ' + esc(f.source || '') + '</span></div>';
    if (f.status === 'error') return '<div class="fb muted">Feedback check failed: ' + esc(f.note || '') + '</div>';
    return '<div class="fb muted">Feedback: ' + esc(f.note || 'not applicable') + '</div>';
  }
  var photoCache = {};
  function photos(m) {
    var md = m.media || []; if (!md.length) return '';
    return '<div class="lbl">Photos from the buyer (' + md.length + ')</div><div class="photos">' + md.map(function (x) {
      return '<img data-p="' + esc(x.path) + '" alt="' + esc(x.name || 'photo') + '"' + (photoCache[x.path] ? ' src="' + photoCache[x.path] + '"' : '') + '>';
    }).join('') + '</div>';
  }
  async function loadPhotos() {
    var imgs = app.querySelectorAll('img[data-p]:not([src])'); if (!imgs.length) return;
    var t = await token(); if (!t) return;
    imgs.forEach(async function (im) {
      var p = im.getAttribute('data-p');
      try {
        if (!photoCache[p]) {
          var r = await fetch(SB + '/storage/v1/object/authenticated/cj-media/' + p, { headers: { apikey: KEY, Authorization: 'Bearer ' + t } });
          if (!r.ok) throw new Error(r.status);
          photoCache[p] = URL.createObjectURL(await r.blob());
        }
        im.src = photoCache[p];
      } catch (e) { im.classList.add('bad'); }
    });
  }
  function card(m) {
    var k = m.msg_key, ed = !!editing[k], b = busy[k];
    var facts = factLines(m.facts, m).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('');
    var warn = (m.warnings || []).length ? '<p class="small" style="color:var(--amber);margin:8px 0 0">' + esc(m.warnings.join(' · ')) + '</p>' : '';
    return '<div class="card' + (m.needs_you ? ' needs' : '') + '" data-k="' + esc(k) + '">' +
      '<div class="row" style="justify-content:space-between"><div class="row"><span class="pill">' + esc(chName(m.channel)) + '</span>' +
      '<span class="subj">' + esc(m.buyer || 'Buyer') + '</span></div>' +
      (m.needs_you ? '<span class="pill need">Needs your call</span>' : '<span class="pill ok">Routine</span>') + '</div>' +
      '<p class="buyer">' + esc(m.buyer_text) + ' <span class="small muted">· ' + esc(ago(m.received_at)) + '</span></p>' + feedback(m) + photos(m) +
      (facts ? '<div class="lbl">What C.J. checked</div><ul class="facts">' + facts + '</ul>' : '') +
      (m.cj_note ? '<div class="lbl">C.J.’s note</div><p class="note">' + esc(m.cj_note) + '</p>' : '') +
      '<div class="lbl">' + (ed ? 'Your reply' : 'Draft reply') + '</div>' +
      '<textarea ' + (ed ? '' : 'readonly ') + 'data-t>' + esc(ed ? editing[k] : m.draft_reply) + '</textarea>' + warn +
      '<div class="acts">' + (ed
        ? '<button class="go" data-a="send-edit"' + (b ? ' disabled' : '') + '>Send my version</button><button data-a="cancel">Cancel</button>'
        : '<button class="go" data-a="approve"' + (b ? ' disabled' : '') + '>Approve and send</button><button data-a="edit">Edit</button><button class="no" data-a="reject"' + (b ? ' disabled' : '') + '>Reject</button>') +
      '</div>' + (ed ? '' : '<div class="acts" style="margin-top:8px"><button data-a="no_reply"' + (b ? ' disabled' : '') + '>No reply needed</button><button class="no" data-a="spam"' + (b ? ' disabled' : '') + '>Spam</button></div>') +
      '<p class="status" data-s></p></div>';
  }
  function noReplyLabel(r) {
    var c = r.closeout || {};
    if (c.status === 'pending') return 'No reply · closing out…';
    if (c.status === 'waiting_seller_central') return 'No reply · marking in Amazon…';
    if (c.status === 'needs_daren') return 'No reply · mark it in Seller Central';
    if (c.status === 'error') return 'No reply · couldn\u2019t mark read';
    return r.channel === 'amazon' ? 'No reply · marked in Amazon' : 'No reply · marked read';
  }
  function recentRow(r) {
    var st = r.state === 'sent' ? '<span class="pill ok">Sent ' + esc(ago(r.sent_at)) + '</span>'
      : r.state === 'approved' || r.state === 'sending' ? '<span class="pill warn">Sending…</span>'
      : r.state === 'send_failed' ? '<span class="pill need">Send failed</span>'
      : r.state === 'no_reply' ? '<span class="pill' + (r.closeout && r.closeout.status === 'needs_daren' ? ' need' : '') + '">' + esc(noReplyLabel(r)) + '</span>'
      : r.state === 'spam' ? '<span class="pill' + (r.spam && r.spam.status === 'error' ? ' need' : '') + '">' + (!r.spam || r.spam.status === 'pending' ? 'Spam · working\u2026' : r.spam.status === 'error' ? 'Spam · failed' : 'Spam · done') + '</span>'
      : '<span class="pill">Rejected</span>';
    if (r.state === 'spam' && r.spam && r.spam.status !== 'pending') {
      var sp = r.spam, txt = (sp.did || []).join('. ') + (sp.unsubscribe ? '. Unsubscribe: ' + sp.unsubscribe : '') + (sp.error ? '. Error: ' + sp.error : '');
      return '<div class="card"><div class="row" style="justify-content:space-between"><span class="small">' + esc(chName(r.channel)) + ' · ' + esc(r.buyer || '') + '</span>' + st + '</div>' +
        '<p class="small" style="margin:6px 0 0;color:var(' + (sp.status === 'error' ? '--red' : '--green') + ')">What C.J. did: ' + esc(txt) + '</p></div>';
    }
    return '<div class="card"><div class="row" style="justify-content:space-between"><span class="small">' + esc(chName(r.channel)) + ' · ' + esc(r.buyer || '') + '</span>' + st + '</div>' +
      (r.state === 'send_failed' ? '<p class="small" style="color:var(--red);margin:6px 0 0">' + esc(r.send_error) + '</p>' : '') + '</div>';
  }


  var ACCT = { combined: 'combined@', daren: 'daren@', gmail: 'Gmail', distinctink: 'info@' };
  var TOPIC_ORDER = ['Law practice', 'DistinctInk', 'Real estate', 'Money & bills', 'Travel', 'Family & personal',
    'Purchases & deliveries', 'Other', 'Notifications & alerts', 'Newsletters & promos'];
  var QUIET = { 'Notifications & alerts': 1, 'Newsletters & promos': 1 };
  var BOXES = ['combined', 'daren', 'gmail', 'distinctink'];
  function tabs() {
    var nc = data && data.waiting ? data.waiting.length : 0, open = (mail && mail.open) || [];
    var h = '<div class="tabs"><button data-tab="cust" class="' + (tab === 'cust' ? 'on' : '') + '">Customers' + (nc ? ' ' + nc : '') + '</button>';
    BOXES.forEach(function (b) {
      var n = open.filter(function (m) { return m.account === b; }).length;
      h += '<button data-tab="' + b + '" class="' + (tab === b ? 'on' : '') + '">' + esc(ACCT[b]) + (n ? ' ' + n : '') + '</button>';
    });
    return h + '</div>';
  }
  function mailCard(m) {
    var k = m.item_key, ed = k in mEdit, hasDraft = m.state === 'review' && m.draft;
    var head = '<div class="row" style="justify-content:space-between"><span class="small">' + esc(ACCT[m.account] || m.account) + ' · ' + esc(m.from_name || m.from_addr || '') +
      ' · ' + esc(ago(m.received_at)) + '</span><span class="row" style="gap:6px">' + (m.is_law ? '<span class="pill need">Law</span>' : '') +
      (group === 'newest' && m.topic ? '<span class="pill">' + esc(m.topic) + '</span>' : '') + '</span></div>';
    var body = '<p class="subj" style="margin:8px 0 0">' + esc(m.subject || '') + '</p>' +
      (m.summary ? '<p class="note" style="margin:4px 0 0">C.J.: ' + esc(m.summary) + '</p>' : (m.state === 'new' ? '<p class="small muted" style="margin:4px 0 0">C.J. is sorting this…</p>' : '')) +
      '<details style="margin-top:6px"><summary class="small muted">Show email</summary><p class="buyer small">' + esc(m.body || '') + '</p></details>';
    var draft = '';
    if (ed) {
      draft = '<div class="lbl">Your reply</div><textarea data-mt>' + esc(mEdit[k]) + '</textarea>' +
        '<div class="acts"><button class="go" data-ma="send_mine">Send my version</button><button data-ma="cancel">Cancel</button></div>';
    } else if (hasDraft) {
      draft = '<div class="lbl">Draft reply</div><textarea readonly>' + esc(m.draft) + '</textarea>' +
        (m.cj_note ? '<p class="note small" style="margin:6px 0 0">' + esc(m.cj_note) + '</p>' : '') +
        '<div class="acts"><button class="go" data-ma="approve">Approve and send</button><button data-ma="edit">Edit</button></div>';
    } else if (m.wants_draft) {
      draft = '<p class="small muted" style="margin:10px 0 0">C.J. is drafting a reply…</p>';
    }
    var acts = ed ? '' : (!hasDraft && !m.wants_draft && !QUIET[m.topic] ? '<div class="acts" style="margin-top:8px"><button data-ma="draft">Draft</button><button data-ma="write">Write</button></div>' : '') +
      '<div class="acts small-acts" style="margin-top:8px"><button data-ma="disregard">Disregard</button><button data-ma="mute">Always disregard</button>' +
      (m.unsub ? '<button data-ma="unsubscribe">Unsubscribe</button>' : '') + '<button class="no" data-ma="spam">Spam</button></div>';
    return '<div class="card' + (m.is_law ? ' needs' : '') + '" data-mk="' + esc(k) + '">' + head + body + draft + acts + '<p class="status" data-ms></p></div>';
  }
  function mailRecent(r) {
    var t = r.state === 'sent' ? 'Sent ' + ago(r.sent_at) : r.state === 'send_failed' ? 'Send failed' : r.state === 'approved' || r.state === 'sending' ? 'Sending…'
      : r.state === 'disregarded' ? 'Disregarded' : r.state === 'unsubscribed' ? (r.closeout && r.closeout.status === 'needs_daren' ? 'Unsubscribe: your turn' : 'Unsubscribed') : 'Spam';
    var bad = r.state === 'send_failed' || (r.spam && r.spam.status === 'error') || (r.closeout && (r.closeout.status === 'error' || r.closeout.status === 'needs_daren'));
    var did = r.state === 'spam' && r.spam && r.spam.status !== 'pending' && r.spam.status !== 'working'
      ? (r.spam.did || []).join('. ') + (r.spam.unsubscribe ? '. Unsubscribe: ' + r.spam.unsubscribe : '') + (r.spam.error ? '. Error: ' + r.spam.error : '')
      : (r.state === 'disregarded' || r.state === 'unsubscribed') && r.closeout && r.closeout.status !== 'pending' && r.closeout.status !== 'working' ? (r.closeout.did || '') + (r.closeout.error ? '. Error: ' + r.closeout.error : '')
      : r.state === 'send_failed' ? r.send_error : '';
    return '<div class="card"><div class="row" style="justify-content:space-between"><span class="small">' + esc(ACCT[r.account] || r.account) + ' · ' + esc(r.from_name || '') +
      ' · ' + esc(r.subject || '') + '</span><span class="pill' + (bad ? ' need' : r.state === 'sent' ? ' ok' : '') + '">' + esc(t) + '</span></div>' +
      (did ? '<p class="small" style="margin:6px 0 0;color:var(' + (bad ? '--red' : '--green') + ')">What C.J. did: ' + esc(did) + '</p>' : '') +
      (r.closeout && r.closeout.url && /^https?:\/\//i.test(r.closeout.url) ? '<p class="small" style="margin:6px 0 0"><a href="' + esc(r.closeout.url) + '" target="_blank" rel="noopener noreferrer">Open the unsubscribe page</a></p>' : '') + '</div>';
  }
  function renderMail() {
    var open = ((mail && mail.open) || []).filter(function (m) { return m.account === tab; }), groups = {}, order;
    open.forEach(function (m) { var g = group === 'newest' ? 'All, newest first' : (m.topic || 'Being sorted'); (groups[g] = groups[g] || []).push(m); });
    order = group === 'newest' ? ['All, newest first'] : ['Being sorted'].concat(TOPIC_ORDER);
    Object.keys(groups).forEach(function (g) { if (order.indexOf(g) < 0) order.push(g); });
    var html = '<div class="row" style="justify-content:space-between;margin-bottom:10px"><span class="small muted">' + open.length + ' open · ' +
      (mail ? 'updated ' + esc(ago(mail.as_of)) : '') + '</span><span class="seg"><button data-grp="topic" class="' + (group === 'topic' ? 'on' : '') + '">By topic</button>' +
      '<button data-grp="newest" class="' + (group === 'newest' ? 'on' : '') + '">Newest first</button></span></div>';
    order.forEach(function (g) {
      var L = groups[g]; if (!L || !L.length) return;
      var quiet = group === 'topic' && QUIET[g];
      var isOpen = window.cjOpen && (g in window.cjOpen) ? window.cjOpen[g] : !quiet;
      html += '<details class="grp"' + (isOpen ? ' open' : '') + ' data-g="' + esc(g) + '"><summary><span>' + esc(g) + '</span><span class="row" style="gap:8px"><span class="pill">' + L.length + '</span>' +
        (quiet ? '<button data-gall="' + esc(g) + '" style="font-size:12px;padding:4px 10px">Disregard all</button>' : '') + '</span></summary>' + L.map(mailCard).join('') + '</details>';
    });
    if (!open.length) html += '<div class="empty"><div class="big">Inbox handled</div>Nothing open from the last two days.</div>';
    var rec = ((mail && mail.recent) || []).filter(function (r) { return r.account === tab; });
    if (rec.length) html += '<div class="lbl" style="margin-top:22px">Last 3 days</div><div class="recent">' + rec.map(mailRecent).join('') + '</div>';
    var rules = (mail && mail.rules) || [];
    if (rules.length) html += '<details class="grp" style="margin-top:22px"><summary><span>Always disregarded (all mailboxes)</span><span class="pill">' + rules.length + '</span></summary>' +
      rules.map(function (r) { return '<div class="card" style="padding:10px 14px"><div class="row" style="justify-content:space-between"><span class="small">' +
        (r.kind === 'contains' ? esc(r.example_subject || ('Mail containing \u201c' + r.value + '\u201d')) : (r.kind === 'domain' ? 'Anyone at ' : '') + esc(r.value) + (r.example_subject ? ' · e.g. ' + esc(r.example_subject) : '')) + ' · caught ' + r.hits + '</span>' +
        '<button data-unmute="' + r.id + '" style="font-size:12px;padding:4px 10px">Stop</button></div></div>'; }).join('') + '</details>';
    return html;
  }

  function render() {
    var w = (data && data.waiting) || [], rec = (data && data.recent) || [];
    setBadge(w.length);
    var pushBanner = ('PushManager' in window && 'serviceWorker' in navigator && Notification.permission === 'default' && pushState !== 'subscribed' && pushState !== 'granted')
      ? '<div class="banner"><span>Turn on the badge so you see when replies are waiting.</span><button class="go" id="np">Turn on</button></div>' : '';
    var installHint = (!navigator.standalone && /iPhone|iPad/.test(navigator.userAgent) && !('PushManager' in window))
      ? '<div class="banner"><span>Add this to your Home Screen (Share, then Add to Home Screen) to get the badge.</span></div>' : '';
    app.innerHTML =
      '<div class="top"><div class="who"><div class="av">CJ</div><div><div class="title">C.J.</div><div class="small muted">' +
      (data ? 'Updated ' + esc(ago(data.as_of)) : '') + (data && data.pending_draft ? ' · drafting ' + data.pending_draft : '') + '</div></div></div>' +
      '<span class="pill' + (w.length ? ' warn' : '') + '">' + w.length + ' waiting</span></div>' + installHint + pushBanner + tabs() +
      (tab !== 'cust' ? renderMail() : (
      (w.length ? w.map(card).join('') : '<div class="empty"><div class="big">All caught up</div>Nothing waiting for you.</div>') +
      (rec.length ? '<div class="lbl" style="margin-top:22px">Last 3 days</div><div class="recent">' + rec.map(recentRow).join('') + '</div>' : '') +
      ((data && data.skipped && data.skipped.length) ? '<div class="lbl" style="margin-top:22px">Not drafted by C.J. (no reply needed, or not a customer)</div><div class="recent">' + data.skipped.map(skippedRow).join('') + '</div>' : ''))) +
      '<p class="center small muted" style="margin-top:26px"><button id="so" style="font-size:13px;padding:6px 12px">Sign out</button></p>';
    var np = document.getElementById('np'); if (np) np.onclick = enablePush;
    loadPhotos();
    document.getElementById('so').onclick = function () { localStorage.removeItem(SKEY); showLogin(); };
  }


  app.addEventListener('click', async function (ev) {
    var tb = ev.target.closest('button[data-tab]'); if (tb) { tab = tb.getAttribute('data-tab'); localStorage.setItem('cj_tab', tab); render(); return; }
    var gb = ev.target.closest('button[data-grp]'); if (gb) { group = gb.getAttribute('data-grp'); localStorage.setItem('cj_group', group); render(); return; }
    var ga = ev.target.closest('button[data-gall]');
    if (ga) {
      ev.preventDefault(); var g = ga.getAttribute('data-gall');
      var L = ((mail && mail.open) || []).filter(function (m) { return m.account === tab && (m.topic || 'Being sorted') === g && m.state !== 'review'; });
      if (!L.length || !confirm('Disregard all ' + L.length + ' in ' + g + '? They get marked read in Gmail and leave this list. Nothing is sent.')) return;
      ga.disabled = true;
      for (var i = 0; i < L.length; i++) { try { await rpc('cj_mail_decide', { p_key: L[i].item_key, p_action: 'disregard' }); } catch (e) {} }
      loadMail(); return;
    }
    var um = ev.target.closest('button[data-unmute]');
    if (um) { ev.preventDefault(); um.disabled = true; try { await rpc('cj_mail_unmute', { p_id: +um.getAttribute('data-unmute') }); } catch (e) {} loadMail(); return; }
    var btn = ev.target.closest('button[data-ma]'); if (!btn) return;
    var c = btn.closest('[data-mk]'), k = c.getAttribute('data-mk'), a = btn.getAttribute('data-ma'), st = c.querySelector('[data-ms]');
    var m = ((mail && mail.open) || []).filter(function (x) { return x.item_key === k; })[0] || {};
    if (a === 'edit') { mEdit[k] = m.draft || ''; render(); return; }
    if (a === 'write') { mEdit[k] = ''; render(); var t = app.querySelector('[data-mk="' + CSS.escape(k) + '"] [data-mt]'); if (t) t.focus(); return; }
    if (a === 'cancel') { delete mEdit[k]; render(); return; }
    var args = { p_key: k, p_action: a };
    if (a === 'mute') {
      var dom = (m.from_addr || '').split('@')[1] || '';
      var ch = prompt('Always disregard mail like this. Future emails are marked read and kept off this list (they stay in your inbox).\n\n' +
        'Type 1 for this sender only: ' + (m.from_addr || '') + '\nType 2 for anyone at ' + dom, '1');
      if (ch === null) return;
      args.p_action = String(ch).trim() === '2' ? 'mute_domain' : 'mute_sender';
    }
    if (a === 'unsubscribe' && !confirm(m.unsub === 'web' ? 'This sender only has an unsubscribe web page. C.J. marks this read and gives you the link to open. Continue?' :
      'Unsubscribe from ' + (m.from_addr || 'this sender') + '? Not reported as spam.')) return;
    if (a === 'send_mine') { var txt = c.querySelector('[data-mt]').value.trim(); if (!txt) { st.style.color = 'var(--red)'; st.textContent = 'Write a reply first'; return; } args.p_text = txt; }
    if (a === 'spam' && !confirm('Mark this as spam? It gets reported in Gmail, and C.J. unsubscribes if the sender offers a safe way.')) return;
    if ((a === 'approve' || a === 'send_mine') && !confirm('Send this reply to ' + (m.from_addr || 'the sender') + '?')) return;
    btn.disabled = true;
    try {
      await rpc('cj_mail_decide', args); delete mEdit[k];
      st.style.color = 'var(--green)';
      st.textContent = a === 'draft' ? 'C.J. will draft it within a few minutes.' : a === 'disregard' ? 'Disregarded. Marked read in Gmail.' :
        a === 'mute' ? 'Done. This and future ones like it are disregarded.' : a === 'unsubscribe' ? 'Unsubscribing within 2 minutes; see Last 3 days.' :
        a === 'spam' ? 'Marked as spam. Done within 2 minutes; see Last 3 days.' : 'Approved. Sends within 2 minutes.';
      setTimeout(loadMail, 900);
    } catch (e) { st.style.color = 'var(--red)'; st.textContent = e.message; btn.disabled = false; }
  });
  app.addEventListener('input', function (ev) {
    var t = ev.target.closest('[data-mt]'); if (!t) return; mEdit[t.closest('[data-mk]').getAttribute('data-mk')] = t.value;
  });
  app.addEventListener('toggle', function (ev) {
    var d = ev.target; if (d.classList && d.classList.contains('grp')) { (window.cjOpen = window.cjOpen || {})[d.getAttribute('data-g')] = d.open; }
  }, true);
  app.addEventListener('click', function (ev) {
    var im = ev.target.closest('img[data-p]'); if (!im || !im.src) return;
    var lb = document.createElement('div'); lb.className = 'lightbox'; lb.innerHTML = '<img src="' + im.src + '" alt="">';
    lb.onclick = function () { lb.remove(); }; document.body.appendChild(lb);
  });
  app.addEventListener('click', async function (ev) {
    var btn = ev.target.closest('button[data-a]'); if (!btn) return;
    var c = btn.closest('[data-k]'), k = c.getAttribute('data-k'), a = btn.getAttribute('data-a');
    var ta = c.querySelector('[data-t]'), st = c.querySelector('[data-s]');
    if (a === 'spam') { if (!confirm('Mark this as spam? C.J. will clear it, report it where it came from, and unsubscribe if the sender offers a way.')) return; btn.disabled = true; try { await rpc('cj_spam', { p_key: k }); st.style.color = 'var(--green)'; st.textContent = 'Marked as spam. C.J. handles it within 2 minutes; see Recent for what she did.'; setTimeout(load, 900); } catch (e) { st.style.color = 'var(--red)'; st.textContent = e.message; btn.disabled = false; } return; }
    if (a === 'dismiss') { btn.disabled = true; try { await rpc('cj_dismiss', { p_key: k }); var cd = btn.closest('.card'); if (cd) cd.remove(); } catch (e) { st.style.color = 'var(--red)'; st.textContent = e.message; btn.disabled = false; } return; }
    if (a === 'unskip') { btn.disabled = true; try { await rpc('cj_unskip', { p_key: k }); st.style.color = 'var(--green)'; st.textContent = 'Sent back to C.J. She drafts it on her next pass.'; setTimeout(load, 900); } catch (e) { st.style.color = 'var(--red)'; st.textContent = e.message; btn.disabled = false; } return; }
    if (a === 'edit') { var m = data.waiting.filter(function (x) { return x.msg_key === k; })[0]; editing[k] = m.draft_reply; render(); var t = app.querySelector('[data-k="' + CSS.escape(k) + '"] [data-t]'); t.focus(); return; }
    if (a === 'cancel') { delete editing[k]; render(); return; }
    var args = { p_key: k, p_action: a === 'send-edit' ? 'edit' : a };
    if (a === 'no_reply' && !confirm('No reply needed? Nothing is sent. It gets marked read' + (c.innerHTML.indexOf('>Amazon<') > -1 ? ' and \u201cNo response needed\u201d in Amazon.' : '.'))) return;
    if (a === 'send-edit') { var txt = ta.value.trim(); if (!txt) { st.textContent = 'Write a reply first'; st.style.color = 'var(--red)'; return; } args.p_text = txt; }
    if (a === 'reject') { var why = prompt('Reject this draft. What was wrong? (optional, helps C.J. learn)'); if (why === null) return; args.p_reason = why; }
    busy[k] = true; btn.disabled = true;
    try {
      await rpc('cj_decide', args); delete editing[k];
      st.style.color = a === 'reject' ? 'var(--muted)' : 'var(--green)';
      st.textContent = a === 'reject' ? 'Rejected. Nothing will be sent.' : a === 'no_reply' ? 'Marked no reply needed. Nothing will be sent.' : 'Approved. Sends within 2 minutes.';
      if (a === 'reject' || a === 'no_reply') st.style.color = 'var(--muted)';
      setTimeout(load, 900);
    } catch (e) { st.style.color = 'var(--red)'; st.textContent = e.message; btn.disabled = false; }
    delete busy[k];
  });
  app.addEventListener('input', function (ev) {
    var ta = ev.target.closest('[data-t]'); if (!ta) return; var k = ta.closest('[data-k]').getAttribute('data-k');
    if (k in editing) editing[k] = ta.value;
  });

  function setBadge(n) {
    try { if (navigator.setAppBadge) { n ? navigator.setAppBadge(n) : navigator.clearAppBadge(); } } catch (e) {}
    try { navigator.serviceWorker && navigator.serviceWorker.ready.then(function (r) { return r.getNotifications({ tag: 'cj-waiting' }); }).then(function (ns) { if (!n) ns.forEach(function (x) { x.close(); }); }); } catch (e) {}
  }
  function u8(b64) { var p = '='.repeat((4 - b64.length % 4) % 4), s = atob((b64 + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(s, function (c) { return c.charCodeAt(0); }); }
  async function enablePush() {
    try {
      diag('enable-click'); var perm = await Notification.requestPermission(); diag('enable-perm-' + perm); if (perm !== 'granted') { alert('macOS answered "' + perm + '" to the notification request, so the badge cannot turn on. Check System Settings > Notifications > C.J.'); render(); return; }
      var reg = await navigator.serviceWorker.ready;
      var sub = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: u8(VAPID) });
      await rpc('cj_push_subscribe', { p_sub: sub.toJSON() }); pushState = 'subscribed';
      diag('enable'); render();
    } catch (e) { diag('enable-failed', e); alert('Could not turn on the badge: ' + e.message); }
  }
  var pushState = 'unknown';
  async function diag(stage, err) {
    var info = { stage: stage, err: err ? String(err && (err.name + ': ' + err.message)) : null, ua: navigator.userAgent,
      standalone: !!(navigator.standalone || (window.matchMedia && matchMedia('(display-mode: standalone)').matches)),
      notif: ('Notification' in window) ? Notification.permission : 'none', push: 'PushManager' in window,
      badgeApi: !!navigator.setAppBadge, sw: !!(navigator.serviceWorker && navigator.serviceWorker.controller), pushState: pushState };
    try { await rpc('cj_client_log', { p_info: info }); } catch (e) {}
  }
  async function resubscribe() {
    try {
      if (!('PushManager' in window)) { pushState = 'no-push'; return diag('boot-v6-no-push'); }
      diag('boot-v12');
      var reg = await Promise.race([navigator.serviceWorker.ready, new Promise(function (_, no) { setTimeout(function () { no(new Error('service worker not ready after 8s')); }, 8000); })]);
      try { pushState = await reg.pushManager.permissionState({ userVisibleOnly: true }); } catch (e) {}
      var sub = await reg.pushManager.getSubscription();
      if (!sub && (pushState === 'granted' || Notification.permission === 'granted'))
        sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: u8(VAPID) });
      if (sub) { await rpc('cj_push_subscribe', { p_sub: sub.toJSON() }); pushState = 'subscribed'; }
      diag('resubscribe'); render();
    } catch (e) { diag('resubscribe-failed', e); }
  }

  async function loadMail() {
    try { mail = await rpc('cj_mail_queue'); if (!Object.keys(mEdit).length && !Object.keys(editing).length) render(); } catch (e) {}
  }
  async function load() {
    try {
      var anyEditing = Object.keys(editing).length > 0 || Object.keys(mEdit).length > 0;
      var both = await Promise.all([rpc('cj_queue'), rpc('cj_mail_queue').catch(function () { return mail; })]);
      data = both[0]; mail = both[1];
      if (!anyEditing) render();
    } catch (e) { if (e.message !== 'Signed out') { if (e.status === 403 || /not allowed/.test(e.message)) showLogin('This login can’t use C.J.'); else app.insertAdjacentHTML('afterbegin', '<p class="err">' + esc(e.message) + '</p>'); } }
  }
  function start() {
    load(); resubscribe(); clearInterval(timer);
    timer = setInterval(function () { if (document.visibilityState === 'visible') load(); }, 60000);
  }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && session()) load(); });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
  if (session()) start(); else showLogin();
})();
