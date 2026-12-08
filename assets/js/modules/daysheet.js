/* ============================================================
   RWG Platform — Day sheet

   One printed page of somebody's day, to put on their desk.

   Carlos, Dec '26: Alejandro works from what is in front of him, not
   from the CRM, so Kathy puts a printed to-do on his desk every office
   day and keys his notes back in afterwards. Carlos wanted the same page
   for himself. The page is built from the same records the Tasks screen
   reads, so nothing is typed twice, with one exception: appointments.
   Partner meetings live on the partners' calendars, which Kathy already
   reads the day before to confirm them, so she types them into the
   window here and they print at the top of the page.

   Office days are Monday to Thursday; Fridays the team works from home,
   so "next office day" skips Friday through Sunday.

   Nothing here writes to the database. The appointments and the one
   setting live in this browser's storage, so Kathy can type tomorrow's
   appointments in the afternoon and print in the morning.
   ============================================================ */
window.RWG = window.RWG || {};

(function () {
  const T = () => RWG.tasks;
  const SD = () => RWG.scorecardData;
  const SC = () => RWG.scorecard;
  const D = () => RWG.data;
  const U = () => RWG.ui;
  const esc = (s) => U().esc(s);
  const dayMs = 86400000;
  const OFFICE_DAYS = [1, 2, 3, 4];   // Mon-Thu; Fridays are from home

  // ── dates ─────────────────────────────────────────────────
  const keyOf = (d) => {
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  };
  const isOffice = (d) => OFFICE_DAYS.indexOf(d.getDay()) >= 0;
  function nextOfficeDay(from) {
    const d = new Date(from.getTime());
    do { d.setDate(d.getDate() + 1); } while (!isOffice(d));
    return d;
  }
  /* Morning on an office day means today's page; any other time it means
     the next office day, because that is when Kathy is getting ahead. */
  function defaultDay(now) {
    now = now || new Date();
    if (isOffice(now) && now.getHours() < 12) return keyOf(now);
    return keyOf(nextOfficeDay(now));
  }
  const longDate = (key) => new Date(key + 'T12:00:00').toLocaleDateString('en-US',
    { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

  // ── per-device memory ─────────────────────────────────────
  const store = {
    get(k, dflt) { try { const v = localStorage.getItem(k); return v == null ? dflt : v; } catch (e) { return dflt; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  };
  const apptKey = (uid, day) => 'rwg.daysheet.appts.' + uid + '.' + day;
  const paperKey = (uid) => 'rwg.daysheet.allpaper.' + uid;

  const money = (n) => '$' + Math.round(Number(n) || 0).toLocaleString('en-US');
  const first = (name) => String(name || '').split(' ')[0];

  // ── what goes on the page ─────────────────────────────────
  /* Everything is asked of the records as they stand when Print is pressed.
     opts.allPaper: also list every signed annuity and investment case that
     has not funded, whoever the agent is. That is for whoever finalizes
     that paperwork (Alejandro, for now), and it is off unless ticked. */
  function gather(uid, day, opts) {
    opts = opts || {};
    const endOfDay = Date.parse(day + 'T23:59:59');
    const startOfDay = Date.parse(day + 'T00:00:00');
    const out = { tasks: [], waiting: [], quiet: [], calls: [], leadAppts: [] };

    if (T() && T().isStarted && T().isStarted()) {
      const held = (RWG.wf && RWG.wf.blockedIds) ? RWG.wf.blockedIds() : {};
      const pri = (t) => t.priority === 'high' ? 0 : t.priority === 'low' ? 2 : 1;
      out.tasks = T().open()
        .filter(t => t.assigneeUid === uid && t.dueDate && t.dueDate <= day && !held[t.id])
        .sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : pri(a) - pri(b)))
        .map(t => ({
          title: t.title || '',
          about: t.relatedLabel || '',
          late: t.dueDate < day ? Math.round((Date.parse(day) - Date.parse(t.dueDate)) / dayMs) : 0,
          high: t.priority === 'high',
          category: t.category || ''
        }));
    }

    if (SD() && SD().isStarted && SD().isStarted()) {
      const cases = SD().cases();
      const stage = (c) => (RWG.pipelines && RWG.pipelines.stageLabel)
        ? RWG.pipelines.stageLabel(c.product, RWG.pipelines.stageForCase(c)) : '';
      const product = (c) => (SC() && SC().productName) ? SC().productName(c.product) : c.product;
      const paperwork = (c) => c.product === 'annuity' || c.product === 'inv';
      out.waiting = cases
        .filter(c => c.state === 'Submitted' && !c.pendingClose
          && (c.agentUid === uid || (opts.allPaper && paperwork(c))))
        .map(c => ({
          client: c.clientName || '(no name)',
          product: product(c),
          stage: stage(c),
          amount: c.product === 'inv' ? (c.aum || c.amount) : c.amount,
          agent: c.agentUid === uid ? '' : first(c.agentName),
          days: Math.max(0, Math.floor((endOfDay - Date.parse(c.stageAt || c.submittedAt || c.createdAt || day)) / dayMs))
        }))
        .sort((a, b) => b.days - a.days);
      out.quiet = cases
        .filter(c => (c.state === 'Opened' || c.state === 'Submitted') && !c.pendingClose && c.agentUid === uid)
        .map(c => ({
          client: c.clientName || '(no name)',
          product: product(c),
          stage: stage(c),
          days: Math.floor((endOfDay - Date.parse(c.updatedAt || c.createdAt || day)) / dayMs),
          submitted: c.state === 'Submitted'
        }))
        .filter(x => x.days >= 14 && !x.submitted)
        .sort((a, b) => b.days - a.days)
        .slice(0, 6);
    }

    /* Leads are only readable by their owner and by partners, so this is
       empty when Kathy prints a partner's page. Partners rarely carry
       leads; their meetings come from the calendar, above. */
    if (D() && D().leadsRaw) {
      const mine = D().leadsRaw().filter(l => l.assignedTo === uid);
      out.calls = mine.filter(l => l.callbackAt && l.callbackAt <= endOfDay)
        .map(l => ({ name: D().fullName(l), late: l.callbackAt < startOfDay }));
      out.leadAppts = mine.filter(l => l.apptDate && l.apptDate >= startOfDay && l.apptDate <= endOfDay)
        .sort((a, b) => a.apptDate - b.apptDate)
        .map(l => ({ name: D().fullName(l),
          time: new Date(l.apptDate).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) }));
    }
    return out;
  }

  // ── the page ──────────────────────────────────────────────
  const box = '<span class="ds-box"></span>';
  function section(title, note, body) {
    return `<section class="ds-sec"><h3>${esc(title)}${note ? ` <span>${esc(note)}</span>` : ''}</h3>${body}</section>`;
  }
  const none = (text) => `<p class="ds-none">${esc(text)}</p>`;
  const lines = (n) => '<div class="ds-lines">' + new Array(n + 1).join('<div></div>') + '</div>';

  /* person: {id, name, role}; appts: typed lines; printedBy: name. */
  function html(person, day, opts) {
    opts = opts || {};
    const g = gather(person.id, day, opts);
    const appts = (opts.appts || []).map(s => String(s).trim()).filter(Boolean);
    const late = g.tasks.filter(t => t.late).length;
    const printedBy = first(opts.printedBy || '');
    const stamp = new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

    const nApp = appts.length + g.leadAppts.length;
    const summary = [
      nApp + ' appointment' + (nApp === 1 ? '' : 's'),
      g.waiting.length + ' waiting to fund',
      g.tasks.length + ' to-do' + (g.tasks.length === 1 ? '' : 's') + (late ? ' (' + late + ' late)' : '')
    ].map(s => `<span style="white-space:nowrap">${esc(s)}</span>`).join(' · ');

    const apptRows = appts.map(a => `<tr><td class="ds-c">${box}</td><td>${esc(a)}</td></tr>`)
      .concat(g.leadAppts.map(a => `<tr><td class="ds-c">${box}</td><td>${esc(a.time)} · ${esc(a.name)} <span class="ds-sub">(lead)</span></td></tr>`));
    const apptHtml = apptRows.length ? `<table class="ds-t">${apptRows.join('')}</table>` : lines(4);

    const waitHtml = g.waiting.length ? `<table class="ds-t">
        <thead><tr><th class="ds-c"></th><th>Client</th><th>Product</th><th>Stage</th><th class="ds-r">Amount</th><th class="ds-r">Waiting</th></tr></thead>
        <tbody>${g.waiting.map(c => `<tr><td class="ds-c">${box}</td>
          <td>${esc(c.client)}${c.agent ? ` <span class="ds-sub">(${esc(c.agent)})</span>` : ''}</td>
          <td>${esc(c.product)}</td><td>${esc(c.stage)}</td>
          <td class="ds-r">${c.amount ? money(c.amount) : ''}</td>
          <td class="ds-r${c.days >= 14 ? ' ds-late' : ''}">${c.days} day${c.days === 1 ? '' : 's'}</td></tr>`).join('')}</tbody></table>`
      : none('Nothing signed and waiting to fund.');

    const taskHtml = g.tasks.length ? `<table class="ds-t"><tbody>${g.tasks.map(t => `<tr><td class="ds-c">${box}</td>
          <td>${t.high ? '<strong>! </strong>' : ''}${esc(t.title)}${t.about ? ` <span class="ds-sub">· ${esc(t.about)}</span>` : ''}</td>
          <td class="ds-r${t.late ? ' ds-late' : ''}">${t.late ? t.late + ' day' + (t.late === 1 ? '' : 's') + ' late' : 'Today'}</td></tr>`).join('')}</tbody></table>`
      : none('No to-dos due.');

    const callHtml = g.calls.length ? `<table class="ds-t"><tbody>${g.calls.map(c => `<tr><td class="ds-c">${box}</td>
          <td>${esc(c.name)}</td><td class="ds-r${c.late ? ' ds-late' : ''}">${c.late ? 'Overdue' : 'Today'}</td></tr>`).join('')}</tbody></table>` : '';

    const quietHtml = g.quiet.length ? `<table class="ds-t"><tbody>${g.quiet.map(c => `<tr><td class="ds-c">${box}</td>
          <td>${esc(c.client)} <span class="ds-sub">· ${esc(c.product)}${c.stage ? ', ' + esc(c.stage) : ''}</span></td>
          <td class="ds-r ds-late">${c.days} days</td></tr>`).join('')}</tbody></table>` : '';

    const tally = person.role === 'admin'
      ? 'COI, connector or P&amp;C meetings this week (goal 3): ' + box + box + box
      : 'First meetings this week (goal 5): ' + box + box + box + box + box;

    return `<div class="ds-page">
      <header class="ds-head">
        <img src="assets/img/logo.png" alt="Resilient Wealth Group">
        <div class="ds-who">
          <div class="ds-eyebrow">Day sheet</div>
          <div class="ds-name">${esc(person.name)}</div>
          <div class="ds-date">${esc(longDate(day))}</div>
        </div>
        <div class="ds-meta">${summary}</div>
      </header>
      ${section('Appointments', appts.length ? 'confirmed the day before' : 'write them in', apptHtml)}
      ${section('Signed, waiting to fund', g.waiting.length ? 'oldest first' : '', waitHtml)}
      ${section('To-dos', late ? 'late items first' : '', taskHtml)}
      ${callHtml ? section('Callbacks from leads', '', callHtml) : ''}
      ${quietHtml ? section('Going quiet', 'no touch in 14+ days', quietHtml) : ''}
      <section class="ds-sec"><p class="ds-tally">${tally}</p></section>
      ${section('Notes', '', lines(6))}
      <footer class="ds-foot">Write on this page. At the end of the day it goes back to ${esc(printedBy || 'the office')}, who updates the CRM.
        <span>Printed ${esc(stamp)}${printedBy ? ' by ' + esc(printedBy) : ''} · Resilient Wealth Group · Wealth, Conducted with Purpose</span></footer>
    </div>`;
  }

  // ── printing ──────────────────────────────────────────────
  function printNow(markup) {
    const old = document.getElementById('ds-print');
    if (old) old.remove();
    const el = document.createElement('div');
    el.id = 'ds-print';
    el.innerHTML = markup;
    document.body.appendChild(el);
    document.body.classList.add('ds-printing');
    const done = () => {
      document.body.classList.remove('ds-printing');
      const p = document.getElementById('ds-print');
      if (p) p.remove();
      window.removeEventListener('afterprint', done);
    };
    window.addEventListener('afterprint', done);
    /* The logo has to be on the page before the print dialog takes its
       picture of it, or the header prints with a hole in it. */
    const img = el.querySelector('img');
    let fired = false;
    const go = () => { if (fired) return; fired = true; window.print(); };
    if (img && !img.complete) { img.onload = go; img.onerror = go; setTimeout(go, 1500); } else go();
  }

  // ── the window ────────────────────────────────────────────
  const g = (id) => { const el = document.getElementById(id); return el ? el.value : ''; };
  function openWindow(whoUid) {
    const me = RWG.app.effectiveUser ? RWG.app.effectiveUser() : RWG.auth.currentUser();
    const users = D().users().filter(u => u.status === 'active');
    const pick = whoUid && whoUid !== 'me' && whoUid !== 'all' ? whoUid : me.id;
    const day = defaultDay();
    const opts = users.map(u => `<option value="${esc(u.id)}" ${u.id === pick ? 'selected' : ''}>${esc(u.name)}</option>`).join('');
    const mount = document.getElementById('modal-mount');
    if (!mount) return;
    mount.innerHTML = `
      <div class="scrim" data-action="close-modal"></div>
      <div class="modal-card">
        <div class="modal-head"><h2>Print a day sheet</h2>
          <p>One page for someone's desk: appointments, cases waiting to fund, to-dos and room to write.</p></div>
        <div class="modal-body">
          <div class="field-row">
            <div class="field-group"><label class="lbl">For</label>
              <select id="ds-who">${opts}</select></div>
            <div class="field-group"><label class="lbl">Day</label>
              <input id="ds-day" type="date" value="${esc(day)}">
              <div class="flex" style="gap:6px;margin-top:6px">
                <button class="btn btn-quiet btn-sm" data-action="ds-day" data-day="${esc(keyOf(new Date()))}">Today</button>
                <button class="btn btn-quiet btn-sm" data-action="ds-day" data-day="${esc(keyOf(nextOfficeDay(new Date())))}">Next office day</button>
              </div></div>
          </div>
          <div class="field-group"><label class="lbl">Appointments <span class="pill-soft" style="font-size:10.5px">one per line</span></label>
            <textarea id="ds-appts" rows="5" placeholder="9:30 AM · Maria Lopez · office&#10;12:00 PM · High Risk lunch · office"></textarea>
            <div class="hint">From the calendar, as confirmed the day before. Kept on this computer for that person and day, so you can type them the afternoon before and print in the morning.</div></div>
          <label class="flex" style="gap:8px;align-items:flex-start;font-size:13px;cursor:pointer">
            <input id="ds-allpaper" type="checkbox" style="margin-top:3px">
            <span>Include every signed annuity and investment case waiting to fund, whoever the agent is.
              <span class="hint" style="display:block">Tick this for whoever finalizes that paperwork. It is remembered for that person.</span></span>
          </label>
        </div>
        <div class="modal-foot">
          <span class="topbar-spacer"></span>
          <button class="btn btn-ghost" data-action="close-modal">Cancel</button>
          <button class="btn btn-gold" data-action="ds-print">Print</button>
        </div>
      </div>`;
    fill();
  }
  // Put back what was typed for this person and day, and their setting.
  function fill() {
    const uid = g('ds-who'), day = g('ds-day');
    const ta = document.getElementById('ds-appts');
    const cb = document.getElementById('ds-allpaper');
    if (ta) ta.value = store.get(apptKey(uid, day), '');
    if (cb) cb.checked = store.get(paperKey(uid), '') === '1';
  }
  function save() {
    const uid = g('ds-who'), day = g('ds-day');
    if (!uid || !day) return;
    store.set(apptKey(uid, day), g('ds-appts'));
    const cb = document.getElementById('ds-allpaper');
    store.set(paperKey(uid), cb && cb.checked ? '1' : '');
  }

  RWG.daysheet = { html, gather, defaultDay, nextOfficeDay, keyOf };

  RWG.modules.register({
    id: 'daysheet',
    title: 'Day sheet',
    enabled: true,
    roles: ['admin', 'agent'],
    actions: {
      'ds-open': (el) => openWindow(el && el.dataset ? el.dataset.who : null),
      'ds-day': (el) => {
        save();
        const inp = document.getElementById('ds-day');
        if (inp) inp.value = el.dataset.day;
        fill();
      },
      'ds-print': () => {
        const uid = g('ds-who'), day = g('ds-day');
        if (!uid || !day) { U().toast('Pick a person and a day'); return; }
        save();
        const u = D().user(uid) || D().users().find(x => x.id === uid);
        if (!u) { U().toast('That person is not on the team list'); return; }
        const me = RWG.auth.currentUser();
        const cb = document.getElementById('ds-allpaper');
        const markup = html({ id: u.id, name: u.name, role: u.role }, day, {
          appts: g('ds-appts').split('\n'),
          allPaper: !!(cb && cb.checked),
          printedBy: me && me.name
        });
        const mount = document.getElementById('modal-mount');
        if (mount) mount.innerHTML = '';
        printNow(markup);
      }
    }
  });

  /* Changing the person or the day swaps in what was saved for them. The
     modal is not a module screen, so it listens for itself. */
  document.addEventListener('change', (e) => {
    if (!e.target) return;
    if (e.target.id === 'ds-who' || e.target.id === 'ds-day') fill();
    if (e.target.id === 'ds-allpaper' || e.target.id === 'ds-appts') save();
  });
  document.addEventListener('input', (e) => {
    if (e.target && e.target.id === 'ds-appts') save();
  });
})();
