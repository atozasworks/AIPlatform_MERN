/**
 * The price list of ONE ATOZAS app, inside that app.
 *
 * It shows exactly what atozasindia.in/pricing shows for the app: Free and every paid plan, the
 * monthly and yearly price, what each plan includes (AI features apart from the others), credit
 * packs and the ATOZAS ONE bundles that cover the app. A plan button sends the whole tab to the
 * central checkout on atozasindia.in; after paying, the buyer comes back to the page they were on.
 * No payment is ever taken inside the app.
 *
 * 1. Mark the place and load the script (no build step, no other scripts):
 *
 *      <div data-atozas-plans></div>
 *      <script src="https://atozasindia.in/billing/client/atozas-plans.js" data-app="ullaapp" defer></script>
 *
 *    On the script or on the <div>:
 *      data-app          your billing app_id (required)
 *      data-tier         the tier the signed-in person has now: free, basic, pro, advanced, business.
 *                        Ask YOUR server (GET /api/billing/me); leave it out for visitors.
 *      data-plan-code    the plan they have (to mark a bundle as theirs)
 *      data-return-url   where checkout comes back to (default: this page)
 *      data-theme        light | dark | auto (default auto: follows the text colour around it)
 *      data-accent       your brand colour for buttons, e.g. #16a34a
 *      data-interval     month | year: the tab that is open first
 *      data-heading      text above the list ("" hides it)
 *      data-issuer       only for local tests, e.g. http://localhost:8000
 *
 * 2. Or from JavaScript (React: call it in an effect with a ref):
 *
 *      AtozasPlans.render(element, { app: 'ullaapp', tier: 'free', planCode: null, theme: 'auto' })
 *        .then(function (r) { r.ok; r.app; });
 *      AtozasPlans.render(element, {...})     // again, with a new tier, redraws in place
 *      AtozasPlans.checkoutUrl({ app, plan, interval, seats, returnUrl })
 *      AtozasPlans.returnedFromCheckout()     // 'success' | 'trial' | '' from ?atozas_billing=
 *
 * 3. The upgrade dialog. When the app's server refuses a feature it answers HTTP 402 with
 *    { code: 'ATOZAS_PLAN', error: 'upgrade_required' | 'limit_reached', message, ... }.
 *
 *      AtozasPlans.watch({ app: 'ullaapp', plansUrl: '/plans' });   // once, at start
 *
 *    From then on every such answer (fetch or XMLHttpRequest / axios) opens a dialog with the
 *    message and a "See plans" button that goes to plansUrl (your page with the price list;
 *    without it: the plan list on atozasindia.in). Or open it yourself:
 *
 *      AtozasPlans.showUpgrade(answer, { app: 'ullaapp', plansUrl: '/plans' });
 *
 * The list is drawn in a shadow root, so the app's own CSS cannot break it and its CSS cannot touch
 * the app. It uses no innerHTML and works with a strict Content Security Policy that allows this
 * script and connections to atozasindia.in.
 *
 * What the list marks as "Your plan" is only for looks. The app's SERVER asks ATOZAS what a person
 * may use (billing/client/README.md).
 */
(function (global) {
  'use strict';

  if (global.AtozasPlans && global.AtozasPlans.render) {
    return;
  }

  var doc = global.document;
  var DEFAULT_ISSUER = 'https://atozasindia.in';
  var RANK = { free: 0, basic: 10, plus: 10, pro: 30, advanced: 40, business: 50 };
  var CACHE_MS = 5 * 60 * 1000;
  var catalogs = {}; // issuer|app -> { at, promise }

  function findOwnScript() {
    if (doc.currentScript) {
      return doc.currentScript;
    }
    var list = doc.getElementsByTagName('script');
    for (var i = list.length - 1; i >= 0; i--) {
      if (/atozas-plans(\.min)?\.js(\?|#|$)/.test(list[i].getAttribute('src') || '')) {
        return list[i];
      }
    }
    return null;
  }
  var own = findOwnScript();

  function attr(el, name) {
    var v = el && el.getAttribute ? el.getAttribute(name) : null;
    return v === null ? undefined : v;
  }
  // The address of atozasindia.in. An app may hand over its SSO address (…/sso): billing is beside it.
  function trimSlash(s) {
    return String(s || '').replace(/\/+$/, '').replace(/\/sso$/i, '');
  }
  function cleanId(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9_]/g, '');
  }

  /** ₹1,49,900 from paise, Indian grouping. */
  function money(paise) {
    var p = Math.abs(Math.round(Number(paise) || 0));
    var rupees = String(Math.floor(p / 100));
    var rest = p % 100;
    if (rupees.length > 3) {
      rupees = rupees.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + rupees.slice(-3);
    }
    return '\u20B9' + rupees + (rest ? '.' + (rest < 10 ? '0' : '') + rest : '');
  }

  function group(n) {
    var s = String(Math.round(Number(n) || 0));
    return s.length > 3 ? s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + s.slice(-3) : s;
  }

  /** h('div', { class: 'x', text: 'Hello' }, [child, ...]) */
  function h(tag, props, children) {
    var el = doc.createElement(tag);
    props = props || {};
    for (var k in props) {
      if (!Object.prototype.hasOwnProperty.call(props, k) || props[k] === undefined || props[k] === null || props[k] === false) {
        continue;
      }
      if (k === 'text') {
        el.textContent = props[k];
      } else if (k === 'class') {
        el.className = props[k];
      } else if (k === 'on') {
        for (var ev in props.on) {
          el.addEventListener(ev, props.on[ev]);
        }
      } else {
        el.setAttribute(k, props[k] === true ? '' : String(props[k]));
      }
    }
    (children || []).forEach(function (c) {
      if (c) {
        el.appendChild(typeof c === 'string' ? doc.createTextNode(c) : c);
      }
    });
    return el;
  }

  // This page without what an earlier checkout added.
  function currentUrl() {
    try {
      var u = new URL(global.location.href);
      ['atozas_billing', 'plan', 'order'].forEach(function (k) { u.searchParams.delete(k); });
      return u.toString();
    } catch (e) {
      return String(global.location.href);
    }
  }

  function returnedFromCheckout() {
    try {
      var v = new URL(global.location.href).searchParams.get('atozas_billing');
      return v === 'success' || v === 'trial' ? v : '';
    } catch (e) {
      return '';
    }
  }

  function checkoutUrl(o) {
    o = o || {};
    var url = new URL(trimSlash(o.issuer || DEFAULT_ISSUER) + '/billing/checkout.php');
    var set = function (k, v) {
      if (v !== undefined && v !== null && v !== '') {
        url.searchParams.set(k, String(v));
      }
    };
    if (o.plan) {
      set('plan', cleanId(o.plan));
    } else {
      set('app', cleanId(o.app));
    }
    set('interval', o.interval === 'year' ? 'year' : (o.interval === 'month' ? 'month' : ''));
    set('seats', o.seats > 0 ? o.seats : '');
    set('source_app', cleanId(o.app));
    set('return_url', o.returnUrl || currentUrl());
    return url.toString();
  }

  function loadCatalog(issuer, app) {
    var key = issuer + '|' + app;
    var hit = catalogs[key];
    if (hit && Date.now() - hit.at < CACHE_MS) {
      return hit.promise;
    }
    var promise = global.fetch(issuer + '/billing/api/catalog.php?app=' + encodeURIComponent(app), {
      credentials: 'omit',
      headers: { Accept: 'application/json' }
    }).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok || !data || !data.ok || !data.apps || !data.apps[0]) {
          throw new Error((data && data.message) || 'HTTP ' + res.status);
        }
        return data;
      });
    });
    promise.catch(function () { delete catalogs[key]; });
    catalogs[key] = { at: Date.now(), promise: promise };
    return promise;
  }

  /* ---------------- look ---------------- */

  var CSS = [
    ':host{display:block;--ap-accent:#2563eb;--ap-accent-ink:#fff;--ap-bg:#fff;--ap-soft:#f4f7fc;--ap-ink:#0f172a;--ap-ink2:#334155;--ap-muted:#64748b;--ap-line:#e2e8f0;--ap-ok:#059669;--ap-ok-bg:#ecfdf5;--ap-warn:#b45309;--ap-warn-bg:#fffbeb}',
    ':host([data-theme=dark]){--ap-bg:#111827;--ap-soft:#1f2937;--ap-ink:#f8fafc;--ap-ink2:#e2e8f0;--ap-muted:#9ca3af;--ap-line:#374151;--ap-ok:#34d399;--ap-ok-bg:rgba(16,185,129,.14);--ap-warn:#fbbf24;--ap-warn-bg:rgba(251,191,36,.12)}',
    '*{box-sizing:border-box}',
    '.ap{font:inherit;color:var(--ap-ink);line-height:1.5;text-align:left}',
    '.head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;margin-bottom:16px}',
    '.head h2{margin:0;font-size:1.35em;line-height:1.25}',
    '.head p{margin:4px 0 0;color:var(--ap-muted);font-size:.9em}',
    '.sw{display:inline-flex;padding:4px;border-radius:999px;background:var(--ap-soft);border:1px solid var(--ap-line);gap:2px}',
    '.sw button{border:0;background:transparent;color:var(--ap-ink2);font:inherit;font-weight:600;font-size:.86em;padding:7px 14px;border-radius:999px;cursor:pointer}',
    '.sw button[aria-pressed=true]{background:var(--ap-accent);color:var(--ap-accent-ink)}',
    '.sw .save{font-size:.78em;opacity:.9;margin-left:4px}',
    '.note{border-radius:12px;padding:11px 14px;font-size:.9em;margin:0 0 14px}',
    '.note.ok{background:var(--ap-ok-bg);color:var(--ap-ok)}',
    '.note.warn{background:var(--ap-warn-bg);color:var(--ap-warn)}',
    '.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(188px,100%),1fr));gap:14px}',
    '.card{background:var(--ap-bg);border:1px solid var(--ap-line);border-radius:16px;padding:18px 16px;display:flex;flex-direction:column;position:relative;min-width:0}',
    '.card.hl{border:2px solid var(--ap-accent);padding:17px 15px}',
    '.card.mine{border:2px solid var(--ap-ok);padding:17px 15px}',
    '.tag{position:absolute;top:-11px;left:14px;background:var(--ap-accent);color:var(--ap-accent-ink);font-size:.7em;font-weight:700;padding:3px 10px;border-radius:999px;white-space:nowrap}',
    '.card.mine .tag{background:var(--ap-ok);color:#fff}',
    '.card h3{margin:0;font-size:1.05em}',
    '.price{display:flex;align-items:baseline;flex-wrap:wrap;gap:5px;margin:8px 0 2px}',
    '.price b{font-size:1.75em;letter-spacing:-.5px;line-height:1.15}',
    '.price span{color:var(--ap-muted);font-size:.84em}',
    '.sub{color:var(--ap-muted);font-size:.78em;min-height:1.3em;margin:0 0 10px}',
    'ul{list-style:none;margin:0 0 14px;padding:0;flex:1}',
    'li{position:relative;padding:3px 0 3px 22px;font-size:.87em;color:var(--ap-ink2)}',
    'li::before{content:"";position:absolute;left:2px;top:.62em;width:11px;height:6px;border-left:2px solid var(--ap-ok);border-bottom:2px solid var(--ap-ok);transform:rotate(-45deg)}',
    'li.t{padding-left:0;margin-top:8px;font-size:.72em;font-weight:700;letter-spacing:.5px;text-transform:uppercase;color:var(--ap-ink)}',
    'li.t::before,li.inh::before{display:none}',
    'li.inh{padding-left:0;color:var(--ap-muted)}',
    '.ai{display:inline-block;background:var(--ap-accent);color:var(--ap-accent-ink);border-radius:5px;padding:0 5px;font-size:.9em;margin-right:5px}',
    '.btn{display:block;width:100%;text-align:center;text-decoration:none;border:0;border-radius:11px;padding:10px 12px;font:inherit;font-weight:600;font-size:.92em;cursor:pointer;background:var(--ap-accent);color:var(--ap-accent-ink)}',
    '.btn:hover{filter:brightness(.94)}',
    '.btn:focus-visible,.sw button:focus-visible,summary:focus-visible{outline:3px solid var(--ap-accent);outline-offset:2px}',
    '.btn.ghost{background:var(--ap-soft);color:var(--ap-ink);border:1px solid var(--ap-line)}',
    '.btn[aria-disabled=true]{opacity:.6;pointer-events:none}',
    '.btn.sm{display:inline-block;width:auto;padding:7px 12px;font-size:.84em;white-space:nowrap}',
    '.more{margin-top:18px}',
    '.more h4{margin:0 0 8px;font-size:1em}',
    '.rows{border:1px solid var(--ap-line);border-radius:14px;background:var(--ap-bg);overflow:hidden}',
    '.row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:11px 14px;border-top:1px solid var(--ap-line);font-size:.9em}',
    '.row:first-child{border-top:0}',
    '.row small{display:block;color:var(--ap-muted)}',
    'details{margin-top:18px;border:1px solid var(--ap-line);border-radius:14px;background:var(--ap-bg);overflow:hidden}',
    'summary{cursor:pointer;padding:12px 14px;font-weight:600}',
    '.tw{overflow-x:auto;border-top:1px solid var(--ap-line)}',
    'table{width:100%;min-width:480px;border-collapse:collapse;font-size:.85em}',
    'th,td{padding:9px 12px;border-bottom:1px solid var(--ap-line);text-align:center;vertical-align:middle}',
    'thead th{background:var(--ap-soft);white-space:nowrap}',
    'thead th small{display:block;font-size:.72em;color:var(--ap-ok);text-transform:uppercase;letter-spacing:.4px}',
    'tbody th{text-align:left;font-weight:500;color:var(--ap-ink2);min-width:170px}',
    'tbody th small{display:block;font-weight:400;color:var(--ap-muted);font-size:.88em}',
    'tr.g th{background:var(--ap-soft);font-weight:700;font-size:.82em;text-transform:uppercase;letter-spacing:.5px;color:var(--ap-ink)}',
    'td.y{color:var(--ap-ok);font-weight:800}',
    'td.n{color:var(--ap-muted);opacity:.6}',
    'td.v{font-weight:600;white-space:nowrap}',
    '.me{background:var(--ap-ok-bg)}',
    'tbody tr:last-child th,tbody tr:last-child td{border-bottom:0}',
    '.foot{margin:14px 0 0;color:var(--ap-muted);font-size:.78em}',
    '.foot a{color:inherit}',
    '.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}',
    '.load{color:var(--ap-muted);padding:18px 0}'
  ].join('\n');

  function addStyles(root) {
    try {
      if ('adoptedStyleSheets' in root && typeof global.CSSStyleSheet === 'function' && 'replaceSync' in global.CSSStyleSheet.prototype) {
        var sheet = new global.CSSStyleSheet();
        sheet.replaceSync(CSS);
        root.adoptedStyleSheets = [sheet];
        return;
      }
    } catch (e) { /* fall through */ }
    root.appendChild(h('style', { text: CSS }));
  }

  // Is the text around the list light (so the page is dark)?
  function looksDark(el) {
    try {
      var m = /rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(global.getComputedStyle(el).color || '');
      return m ? (0.2126 * m[1] + 0.7152 * m[2] + 0.0722 * m[3]) / 255 > 0.6 : false;
    } catch (e) {
      return false;
    }
  }

  // Black or white text on the accent colour, whichever reads better.
  function inkOn(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) {
      return '';
    }
    var n = parseInt(m[1], 16);
    var lum = (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
    return lum > 0.62 ? '#0f172a' : '#fff';
  }

  /* ---------------- drawing ---------------- */

  function featureItems(lines) {
    var items = [];
    if (!lines) {
      return items;
    }
    if (lines.inherits && (lines.ai.length || lines.other.length)) {
      items.push(h('li', { class: 'inh', text: 'Everything in ' + lines.inherits + ', and:' }));
    }
    if (lines.ai.length) {
      items.push(h('li', { class: 't' }, [h('span', { class: 'ai', text: 'AI' }), 'features']));
      lines.ai.forEach(function (t) { items.push(h('li', { text: t })); });
    }
    if (lines.other.length) {
      if (lines.ai.length) {
        items.push(h('li', { class: 't', text: 'Other features' }));
      }
      lines.other.forEach(function (t) { items.push(h('li', { text: t })); });
    }
    return items;
  }

  function comparison(table, tier) {
    var head = [h('th', { scope: 'col' }, [h('span', { class: 'sr', text: 'Feature' })])];
    table.tiers.forEach(function (t) {
      var mine = tier && t.tier === tier;
      head.push(h('th', { scope: 'col', class: mine ? 'me' : '' }, [t.label, mine ? h('small', { text: 'Your plan' }) : null]));
    });
    var body = [];
    table.groups.forEach(function (g) {
      body.push(h('tr', { class: 'g' }, [h('th', { scope: 'colgroup', colspan: table.tiers.length + 1 }, [g.ai ? h('span', { class: 'ai', text: 'AI' }) : null, g.title])]));
      g.rows.forEach(function (r) {
        var cells = [h('th', { scope: 'row' }, [r.label, r.description ? h('small', { text: r.description }) : null])];
        table.tiers.forEach(function (t) {
          var c = r.cells[t.tier] || { value: false, text: '' };
          var me = tier && t.tier === tier ? ' me' : '';
          if (c.value === false) {
            cells.push(h('td', { class: 'n' + me }, [h('span', { class: 'sr', text: 'Not included' }), h('span', { 'aria-hidden': 'true', text: '\u2014' })]));
          } else if (c.text === 'Included') {
            cells.push(h('td', { class: 'y' + me }, [h('span', { class: 'sr', text: 'Included' }), h('span', { 'aria-hidden': 'true', text: '\u2713' })]));
          } else {
            cells.push(h('td', { class: 'v' + me, text: c.text }));
          }
        });
        body.push(h('tr', {}, cells));
      });
    });
    return h('div', { class: 'tw' }, [h('table', {}, [h('thead', {}, [h('tr', {}, head)]), h('tbody', {}, body)])]);
  }

  function draw(state) {
    var o = state.options;
    var data = state.data;
    var app = data.apps[0];
    var interval = state.interval;
    var tier = o.tier ? (o.tier === 'plus' ? 'basic' : o.tier) : '';
    var myRank = tier && RANK[tier] !== undefined ? RANK[tier] : -1;
    var open = !!app.payments_enabled;
    var root = state.root;
    while (root.firstChild && root.firstChild.nodeName !== 'STYLE') {
      root.removeChild(root.firstChild);
    }
    while (root.lastChild && root.lastChild.nodeName !== 'STYLE') {
      root.removeChild(root.lastChild);
    }

    var hasYear = app.plans.some(function (p) { return p.price_year > 0; });
    var per = function (p) { return '/' + (interval === 'year' ? 'year' : 'month') + (p.per_seat ? ' per user' : '') + (p.gst_suffix || ''); };
    var price = function (p) { return interval === 'year' && p.price_year > 0 ? p.price_year : p.price_month; };
    var link = function (p) {
      return checkoutUrl({ issuer: o.issuer, app: app.app_id, plan: p.plan_code, interval: p.kind === 'topup' ? '' : (interval === 'year' && p.price_year > 0 ? 'year' : 'month'), seats: p.per_seat ? p.min_seats : 0, returnUrl: o.returnUrl });
    };
    var account = o.issuer + '/billing/account.php';

    var parts = [];
    var heading = o.heading === undefined ? 'Plans for ' + app.name : o.heading;
    var sw = hasYear ? h('div', { class: 'sw', role: 'group', 'aria-label': 'Billing period' }, ['month', 'year'].map(function (iv) {
      return h('button', {
        type: 'button', 'aria-pressed': interval === iv ? 'true' : 'false',
        on: { click: function () { state.interval = iv; draw(state); } }
      }, [iv === 'month' ? 'Monthly' : 'Yearly', iv === 'year' ? h('span', { class: 'save', text: '2 months free' }) : null]);
    })) : null;
    parts.push(h('div', { class: 'head' }, [
      h('div', {}, [heading ? h('h2', { text: heading }) : null, h('p', { text: 'One ATOZAS account. You pay on atozasindia.in and come straight back.' })]),
      sw
    ]));

    var back = returnedFromCheckout();
    if (back) {
      parts.push(h('p', { class: 'note ok', role: 'status', text: back === 'trial' ? 'Your free trial has started.' : 'Payment received. Your plan is active.' }));
    }
    if (!open) {
      parts.push(h('p', { class: 'note warn', text: 'Paid plans for ' + app.name + ' open soon. Until then everything stays free to use.' }));
    }

    var cards = [];
    if (app.free_features) {
      var freeMine = tier === 'free';
      cards.push(h('div', { class: 'card' + (freeMine ? ' mine' : '') }, [
        freeMine ? h('span', { class: 'tag', text: 'Your plan' }) : null,
        h('h3', { text: 'Free' }),
        h('div', { class: 'price' }, [h('b', { text: money(0) })]),
        h('p', { class: 'sub', text: 'No card needed' }),
        h('ul', {}, featureItems(app.free_features)),
        freeMine || myRank > 0 ? null : h('a', { class: 'btn ghost', href: app.url || '#', text: 'Use Free' })
      ]));
    }
    app.plans.forEach(function (p) {
      var rank = RANK[p.tier] !== undefined ? RANK[p.tier] : p.tier_rank;
      var mine = (o.planCode && o.planCode === p.plan_code) || (!o.planCode && tier && tier === p.tier);
      var covered = !mine && myRank >= rank && myRank > 0;
      var items = featureItems(p.app_features);
      // The plan's general lines (storage, support). "Everything in Plus" is already said above them.
      (p.features || []).filter(function (t) {
        return !(items.length && /^everything in /i.test(t));
      }).slice(0, items.length ? 3 : 6).forEach(function (t) { items.push(h('li', { text: t })); });
      var button;
      if (!open) {
        button = h('a', { class: 'btn ghost', 'aria-disabled': 'true', text: 'Opens soon' });
      } else if (mine) {
        button = h('a', { class: 'btn ghost', href: account, text: 'Manage plan' });
      } else if (covered) {
        button = h('a', { class: 'btn ghost', href: account, text: 'Included in your plan' });
      } else {
        button = h('a', { class: 'btn' + (p.highlight || myRank > 0 ? '' : ' ghost'), href: link(p), text: (myRank > 0 ? 'Upgrade to ' : 'Get ') + p.name });
      }
      var y = p.price_year, m = p.price_month;
      var sub = '';
      if (m > 0 && y > 0) {
        sub = interval === 'year' ? '= ' + money(Math.round(y / 12)) + '/month' : 'or ' + money(y) + '/year';
      }
      if (p.trial_days > 0 && !mine && !covered) {
        sub = (sub ? sub + ' \u00B7 ' : '') + p.trial_days + '-day free trial';
      }
      cards.push(h('div', { class: 'card' + (mine ? ' mine' : (p.highlight ? ' hl' : '')) }, [
        mine ? h('span', { class: 'tag', text: 'Your plan' }) : (p.highlight ? h('span', { class: 'tag', text: 'Most popular' }) : null),
        h('h3', { text: p.name }),
        h('div', { class: 'price' }, [h('b', { text: money(price(p)) }), h('span', { text: per(p) })]),
        h('p', { class: 'sub', text: sub }),
        h('ul', {}, items),
        button
      ]));
    });
    parts.push(h('div', { class: 'cards' }, cards));

    if (app.feature_table && app.feature_table.groups.length) {
      parts.push(h('details', { open: o.compare === 'open' }, [
        h('summary', { text: 'Compare every feature' }),
        comparison(app.feature_table, tier)
      ]));
    }

    if (open && app.packs && app.packs.length) {
      parts.push(h('div', { class: 'more' }, [
        h('h4', { text: 'Credit packs' }),
        h('div', { class: 'rows' }, app.packs.map(function (p) {
          return h('div', { class: 'row' }, [
            h('div', {}, [h('strong', { text: p.name }), h('small', { text: group(p.credits) + ' credits \u00B7 pay once, they never expire' })]),
            h('a', { class: 'btn sm ghost', href: link(p), text: money(p.price_month) + (p.gst_suffix || '') })
          ]);
        }))
      ]));
    }

    var bundles = (data.bundles || []).filter(function (b) { return b.kind === 'bundle' && b.seats <= 1; }).slice(0, 3);
    if (open && bundles.length && o.bundles !== 'hide') {
      parts.push(h('div', { class: 'more' }, [
        h('h4', { text: 'Or every ATOZAS app with one plan' }),
        h('div', { class: 'rows' }, bundles.map(function (b) {
          var gives = b.apps && b.apps[app.app_id];
          var mine = o.planCode === b.plan_code;
          return h('div', { class: 'row' }, [
            h('div', {}, [
              h('strong', { text: b.name + (mine ? ' \u2013 your plan' : '') }),
              h('small', { text: (gives ? app.name + ' ' + (gives === 'basic' ? 'Plus' : gives.charAt(0).toUpperCase() + gives.slice(1)) + ' and ' : '') + (Object.keys(b.apps || {}).length - 1) + ' more apps' })
            ]),
            h('a', { class: 'btn sm ghost', href: mine ? account : link(b), text: mine ? 'Manage' : money(price(b)) + '/' + (interval === 'year' && b.price_year > 0 ? 'yr' : 'mo') + (b.gst_suffix || '') })
          ]);
        }))
      ]));
    }

    parts.push(h('p', { class: 'foot' }, [
      'Prices in \u20B9' + (data.prices_include_gst ? ', GST included unless a price says + GST' : '') + '. Secure payments by Razorpay on atozasindia.in, by AtoZ Automation Solutions Pvt. Ltd. ',
      h('a', { href: o.issuer + '/pricing#app-' + app.app_id, target: '_blank', rel: 'noopener', text: 'All ATOZAS plans' }),
      myRank > 0 ? ' \u00B7 ' : null,
      myRank > 0 ? h('a', { href: account, target: '_blank', rel: 'noopener', text: 'My plans and invoices' }) : null
    ]));

    var box = h('div', { class: 'ap' }, parts);
    root.appendChild(box);
  }

  /**
   * Draw the price list of options.app into element. Call again with new options (a new tier after
   * checkout, another theme) to redraw. Resolves to { ok, app } or { ok: false, error }.
   */
  function render(element, options) {
    if (!element || !element.nodeType) {
      return Promise.resolve({ ok: false, error: 'no_element' });
    }
    var o = {};
    var given = options || {};
    var read = function (name, dataName) {
      var v = given[name];
      if (v === undefined) { v = attr(element, 'data-' + dataName); }
      if (v === undefined) { v = attr(own, 'data-' + dataName); }
      return v;
    };
    o.app = cleanId(read('app', 'app'));
    o.issuer = trimSlash(read('issuer', 'issuer') || DEFAULT_ISSUER);
    o.tier = cleanId(read('tier', 'tier'));
    o.planCode = cleanId(read('planCode', 'plan-code'));
    o.returnUrl = read('returnUrl', 'return-url') || '';
    o.theme = read('theme', 'theme') || 'auto';
    o.accent = read('accent', 'accent') || '';
    o.heading = read('heading', 'heading');
    o.compare = read('compare', 'compare') || '';
    o.bundles = read('bundles', 'bundles') || '';
    var firstInterval = read('interval', 'interval') === 'year' ? 'year' : 'month';
    if (!o.app) {
      return Promise.resolve({ ok: false, error: 'app_required' });
    }

    var state = element.__atozasPlans;
    if (!state) {
      var root = element.attachShadow ? (element.shadowRoot || element.attachShadow({ mode: 'open' })) : element;
      addStyles(root);
      state = element.__atozasPlans = { root: root, interval: firstInterval, data: null };
      root.appendChild(h('p', { class: 'load', role: 'status', text: 'Loading plans\u2026' }));
    }
    state.options = o;
    element.setAttribute('data-theme', o.theme === 'dark' || (o.theme !== 'light' && looksDark(element)) ? 'dark' : 'light');
    if (/^#?[0-9a-f]{6}$/i.test(o.accent)) {
      var accent = o.accent.charAt(0) === '#' ? o.accent : '#' + o.accent;
      element.style.setProperty('--ap-accent', accent);
      element.style.setProperty('--ap-accent-ink', inkOn(accent));
    }

    return loadCatalog(o.issuer, o.app).then(function (data) {
      state.data = data;
      draw(state);
      return { ok: true, app: data.apps[0] };
    }).catch(function (err) {
      var root = state.root;
      while (root.lastChild && root.lastChild.nodeName !== 'STYLE') {
        root.removeChild(root.lastChild);
      }
      root.appendChild(h('div', { class: 'ap' }, [
        h('p', { class: 'note warn', role: 'alert', text: 'The plans could not be loaded just now.' }),
        h('a', { class: 'btn sm', href: o.issuer + '/pricing#app-' + o.app, text: 'See the plans on atozasindia.in' })
      ]));
      return { ok: false, error: String((err && err.message) || err) };
    });
  }

  /* ---------------- the upgrade dialog ---------------- */

  var DIALOG_CSS = [
    ':host{all:initial}',
    '.bg{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(15,23,42,.55);font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif}',
    '.box{width:100%;max-width:420px;background:#fff;color:#0f172a;border-radius:18px;padding:24px 22px 20px;box-shadow:0 24px 60px rgba(15,23,42,.35);text-align:center;line-height:1.5}',
    '.ic{width:52px;height:52px;border-radius:50%;margin:0 auto 12px;display:flex;align-items:center;justify-content:center;background:#fef3c7;color:#b45309;font-size:26px}',
    'h2{margin:0 0 8px;font-size:19px;line-height:1.3}',
    'p{margin:0 0 6px;font-size:14.5px;color:#334155}',
    '.sm{font-size:12.5px;color:#64748b}',
    '.row{display:flex;gap:10px;margin-top:18px}',
    'a,button{flex:1;display:block;border:0;border-radius:11px;padding:11px 12px;font:inherit;font-size:14.5px;font-weight:600;cursor:pointer;text-decoration:none;text-align:center}',
    '.go{background:var(--ap-accent,#2563eb);color:var(--ap-accent-ink,#fff)}',
    '.no{background:#f1f5f9;color:#0f172a}',
    'a:focus-visible,button:focus-visible{outline:3px solid #2563eb;outline-offset:2px}',
    '@media (prefers-color-scheme:dark){.box{background:#111827;color:#f8fafc}p{color:#e2e8f0}.sm{color:#9ca3af}.no{background:#1f2937;color:#f8fafc}}'
  ].join('\n');
  var openDialog = null;
  var watchOptions = null;

  function isPlanAnswer(data) {
    return !!data && typeof data === 'object' && (data.code === 'ATOZAS_PLAN' || data.error === 'upgrade_required' || data.error === 'limit_reached')
      && (data.error === 'upgrade_required' || data.error === 'limit_reached');
  }

  /**
   * Open the dialog for a refused feature. info: the 402 answer of the app's server.
   * options: { app, plansUrl, issuer, accent, onClose }. Returns a function that closes it.
   */
  function showUpgrade(info, options) {
    info = info || {};
    var o = options || watchOptions || {};
    var app = cleanId(o.app || info.app_id || attr(own, 'data-app'));
    if (openDialog) {
      openDialog();
    }
    var limit = info.error === 'limit_reached';
    var target = o.plansUrl || checkoutUrl({ issuer: o.issuer || attr(own, 'data-issuer'), app: app });
    var host = h('div', { 'data-atozas-upgrade': '' });
    var root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
    root.appendChild(h('style', { text: DIALOG_CSS }));
    var last = doc.activeElement;
    function close() {
      if (host.parentNode) {
        host.parentNode.removeChild(host);
      }
      doc.removeEventListener('keydown', onKey, true);
      openDialog = null;
      if (last && last.focus) {
        try { last.focus(); } catch (e) { /* gone */ }
      }
      if (typeof o.onClose === 'function') {
        o.onClose();
      }
    }
    function onKey(e) {
      if (e.key === 'Escape') {
        close();
      }
    }
    var title = limit ? 'You have reached your limit' : (info.min_tier_label ? 'This is a ' + info.min_tier_label + ' feature' : 'Upgrade to use this');
    var message = info.message || (limit ? 'You have used everything your plan gives for now.' : 'Your plan does not include this.');
    var go = h('a', { class: 'go', href: target, text: 'See plans' });
    var no = h('button', { class: 'no', type: 'button', text: 'Not now', on: { click: close } });
    var bg = h('div', { class: 'bg', on: { click: function (e) { if (e.target === bg) { close(); } } } }, [
      h('div', { class: 'box', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, [
        h('div', { class: 'ic', 'aria-hidden': 'true', text: limit ? '\u23F3' : '\uD83D\uDD12' }),
        h('h2', { text: title }),
        h('p', { text: message }),
        info.tier_label ? h('p', { class: 'sm', text: 'Your plan now: ' + info.tier_label }) : null,
        h('div', { class: 'row' }, [no, go])
      ])
    ]);
    if (/^#?[0-9a-f]{6}$/i.test(o.accent || '')) {
      var accent = o.accent.charAt(0) === '#' ? o.accent : '#' + o.accent;
      bg.style.setProperty('--ap-accent', accent);
      bg.style.setProperty('--ap-accent-ink', inkOn(accent));
    }
    root.appendChild(bg);
    (doc.body || doc.documentElement).appendChild(host);
    doc.addEventListener('keydown', onKey, true);
    openDialog = close;
    try { go.focus(); } catch (e) { /* not focusable yet */ }
    try {
      global.dispatchEvent(new global.CustomEvent('atozas:upgrade', { detail: info }));
    } catch (e) { /* old browser */ }
    return close;
  }

  /** Show the dialog if data is a refused-feature answer. Returns true when it was one. */
  function handle(data, options) {
    if (!isPlanAnswer(data)) {
      return false;
    }
    showUpgrade(data, options);
    return true;
  }

  /**
   * Watch every request of the page (fetch and XMLHttpRequest): a 402 answer with
   * code "ATOZAS_PLAN" opens the upgrade dialog. Call once. options: { app, plansUrl, accent }.
   */
  function watch(options) {
    var first = !watchOptions;
    watchOptions = options || {};
    if (!first) {
      return;
    }
    if (typeof global.fetch === 'function') {
      var realFetch = global.fetch;
      global.fetch = function () {
        return realFetch.apply(this, arguments).then(function (res) {
          if (res && res.status === 402) {
            try {
              res.clone().json().then(function (data) { handle(data); }).catch(function () {});
            } catch (e) { /* body not readable */ }
          }
          return res;
        });
      };
    }
    if (global.XMLHttpRequest && global.XMLHttpRequest.prototype) {
      var realSend = global.XMLHttpRequest.prototype.send;
      global.XMLHttpRequest.prototype.send = function () {
        var xhr = this;
        try {
          xhr.addEventListener('load', function () {
            if (xhr.status !== 402) {
              return;
            }
            try {
              var data = xhr.responseType === 'json' ? xhr.response
                : (xhr.responseType === '' || xhr.responseType === 'text' ? JSON.parse(xhr.responseText) : null);
              handle(data);
            } catch (e) { /* not JSON */ }
          });
        } catch (e) { /* ignore */ }
        return realSend.apply(this, arguments);
      };
    }
  }

  function auto() {
    var list = doc.querySelectorAll('[data-atozas-plans]');
    for (var i = 0; i < list.length; i++) {
      if (!list[i].__atozasPlans) {
        render(list[i], {});
      }
    }
  }

  global.AtozasPlans = {
    render: render,
    checkoutUrl: checkoutUrl,
    returnedFromCheckout: returnedFromCheckout,
    showUpgrade: showUpgrade,
    handle: handle,
    watch: watch,
    money: money
  };

  if (!own || attr(own, 'data-manual') === undefined) {
    if (doc.readyState === 'loading') {
      doc.addEventListener('DOMContentLoaded', auto);
    } else {
      auto();
    }
  }
})(window);
