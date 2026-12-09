/* ============================================================
   RWG Platform — Holiday Cards

   Carlos, 8 Dec '26: "put this spreadsheet somewhere in the CRM site so
   that people can upload their clients/prospects and we don't have
   duplicates."

   The assignment the team was given, field for field: name, category
   (Client / Pipeline / Prospect), email, mailing address if known, phone,
   why they are getting a card, and the 2027 follow-up it sets up. Due
   Friday 12 Dec so the cards land before Christmas.

   What this screen adds over a shared sheet is all in the add window:
     · Type a name and the CRM's own people come up. Pick one and their
       email, phone and mailing address fill themselves in, so nobody
       retypes an address the book already has.
     · While you type, every card the person might already be on is shown.
       The same person in the CRM, or the same email, cannot be added a
       second time: you sign the existing card instead. A matching phone,
       name, address or household has to be confirmed as a different
       person before it saves.

   Everyone sees the whole list. The duplicate check only works if you
   can see who a colleague already has, and it holds nothing the Contacts
   screen does not already show the whole team.

   Carlos, 9 Dec '26, two more:
     · "add the Insert Date on the section that we take notes, so that it
       behaves the same as the Tasks." The why box is the CRM's own notes
       editor now, the one Tasks, contacts and cases use, Insert date and
       all, so every entry says when and who.
     · "assign certain people/prospects in this Holiday Cards area to other
       agents." A card has an Assigned to, like a task: in its window one at
       a time, or Select, tick several, Assign to. Whoever it is assigned to
       writes it and does the follow-up, and it shows under their Mine.
       Open to anyone, as task assigning is.
   ============================================================ */
window.RWG = window.RWG || {};

(function () {
  const HD = () => RWG.holiday;
  const U = () => RWG.ui;
  const esc = (s) => U().esc(s);
  const $ = (id) => document.getElementById(id);

  const st = {
    q: '', quick: '', colf: {}, sortKey: 'added', sortDir: 'desc',
    form: null,       // the open add/edit window: { id, contactId, householdId, leadId, link, baseline, ack, ackKey }
    sel: null,        // Select mode: { cardId: 1 } while picking cards to assign, null otherwise
    assignTo: ''      // who the picked cards go to, kept across repaints
  };

  const me = () => RWG.auth.currentUser() || {};
  const viewer = () => (RWG.app && RWG.app.effectiveUser ? RWG.app.effectiveUser() : null) || me();
  const isAdmin = () => (RWG.app && RWG.app.effectiveRole)
    ? RWG.app.effectiveRole() === 'admin'
    : !!(RWG.auth && RWG.auth.isAdmin && RWG.auth.isAdmin());
  const clip = (s, n) => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const andList = (a) => a.length <= 1 ? (a[0] || '') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];

  // The roster's name wins, so a renamed teammate reads right everywhere;
  // the name stamped on the card is the fallback for someone who has left.
  function userName(uid, fallback) {
    const u = RWG.data && RWG.data.user ? RWG.data.user(uid) : null;
    return (u && u.name) || fallback || 'Someone';
  }
  // The writer first, then whoever else is signing.
  function fromNames(c) {
    return HD().signers(c).map(uid => userName(uid,
      uid === c.assignedTo ? c.assignedToName : uid === c.addedBy ? c.addedByName : ''));
  }
  // Who handed this card to its writer, when it was someone else.
  function handedBy(c) {
    return c && c.assignedBy && c.assignedBy !== HD().owner(c) ? userName(c.assignedBy, c.assignedByName) : '';
  }
  const handedTo = (c, uid) => !!uid && HD().owner(c) === uid && !!c.assignedBy && c.assignedBy !== uid;
  const firstName = (n) => String(n || '').split(' ')[0];
  const canDelete = (c) => isAdmin() || (c && c.addedBy === me().id);

  /* The people a card can be assigned to: the active team, by name. A writer
     who has since left stays in the list, marked, so opening their card and
     saving an address does not quietly hand it to someone else. */
  function teamOptions(selected, keepName) {
    const roster = RWG.data && RWG.data.users ? RWG.data.users().filter(u => u.status === 'active') : [];
    const list = (roster.length ? roster : [me()]).slice()
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    if (selected && !list.some(u => u.id === selected)) {
      list.unshift({ id: selected, name: userName(selected, keepName) + ' (no longer active)' });
    }
    return list.map(u => `<option value="${esc(u.id)}" ${u.id === selected ? 'selected' : ''}>${esc(u.name || 'Someone')}${u.id === me().id ? ' (me)' : ''}</option>`).join('');
  }

  // ── "New" in the sidebar until you have been here once ──────────
  const seenKey = () => 'rwg.holiday.seen.' + (me().id || '') + '.' + HD().season();
  function seen() { try { return localStorage.getItem(seenKey()) === '1'; } catch (e) { return true; } }
  function markSeen() {
    if (seen()) return;
    try { localStorage.setItem(seenKey(), '1'); } catch (e) {}
    const b = document.querySelector('.nav-item[data-view="holiday"] .badge');
    if (b) b.remove();
  }
  function navBadge() {
    if (!RWG.holiday || seen()) return 0;
    const due = HD().dueDate();
    return (!due || new Date().toISOString().slice(0, 10) <= due) ? 'New' : 0;
  }

  // ── the deadline, said plainly ─────────────────────────────
  function dueChip() {
    const due = HD().dueDate(); if (!due) return '';
    const p = due.split('-').map(Number);
    const d = new Date(p[0], p[1] - 1, p[2]);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const days = Math.round((d - today) / 86400000);
    const label = d.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
    const text = days > 1 ? `Due ${label} · ${days} days left`
      : days === 1 ? `Due tomorrow, ${label}`
      : days === 0 ? 'Due today'
      : `Was due ${label}`;
    return `<span class="hc-due${days < 0 ? ' late' : days <= 2 ? ' soon' : ''}">${esc(text)}</span>`;
  }

  // ── the table ──────────────────────────────────────────────
  const CAT_CLASS = { Client: 'tier-high', Pipeline: 'tier-gold', Prospect: 'chip-clicked', COI: 'tier-low' };

  // Two lines, the way it sits on the envelope, so the column stays narrow.
  function addrCell(c) {
    const H = HD(), a = H.normAddr(c.address), line = H.addrLine(c.address);
    if (!line) return '<span class="chip tier-medium">No address yet</span>';
    const street = [a.line1, a.line2].filter(Boolean).join(', ');
    const town = [a.city, [a.state, a.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    const lines = `<div class="cell-sub hc-env" title="${esc(line)}">${esc(clip(street, 30))}${town ? `<br>${esc(clip(town, 30))}` : ''}</div>`;
    return H.mailable(c.address) ? lines
      : `<span class="chip tier-medium" title="A street and a ZIP or city are needed to mail it">Incomplete</span>${lines}`;
  }
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : (many || one + 's'));

  function columns() {
    const H = HD();
    return [
      { key: 'name', label: 'Name', cls: 'hc-wrap hc-w-name', val: c => c.name || '',
        cell: c => {
          const body = `<div class="cell-name">${esc(c.name || '(no name)')}${c.contactId ? '<span class="hc-crm" title="Linked to this person in the CRM">CRM</span>' : ''}</div>
            <div class="cell-sub">${esc([c.email, c.phone].filter(Boolean).join(' · ') || 'No email or phone')}</div>`;
          // In Select mode the box rides in the name cell: no extra column,
          // so the table still fits a laptop.
          return st.sel ? `<div class="hc-namecell"><input type="checkbox" class="hc-pick" data-action="hc-sel" data-id="${esc(c.id)}"
              ${st.sel[c.id] ? 'checked' : ''} aria-label="Select ${esc(c.name || 'this card')}"><div>${body}</div></div>` : body;
        } },
      { key: 'category', label: 'Category', filter: true, val: c => c.category || '',
        cell: c => `<span class="chip ${CAT_CLASS[c.category] || 'pill-soft'}">${esc(c.category || '—')}</span>` },
      { key: 'address', label: 'Mailing address', val: c => H.addrLine(c.address), cell: addrCell },
      { key: 'why', label: 'Why a card', cls: 'hc-wrap hc-w-text', val: c => H.plain(c.why),
        cell: c => {
          const t = H.plain(c.why);
          return t ? `<div class="cell-sub hc-clamp" title="${esc(t.slice(0, 600))}">${esc(clip(t, 140))}</div>` : '<span class="cell-sub">—</span>';
        } },
      { key: 'followUp', label: '2027 follow-up', cls: 'hc-wrap hc-w-fu', filter: true, val: c => c.followUpType || '',
        cell: c => (c.followUpType || c.followUp)
          ? `<div class="cell-sub hc-clamp" title="${esc(clip(c.followUp, 400))}">${c.followUpType ? `<b class="hc-fu">${esc(c.followUpType)}</b> ` : ''}${esc(clip(c.followUp, 110))}</div>`
          : '<span class="cell-sub">—</span>' },
      // When it was added rides under the names: one column fewer, so the
      // table fits a laptop without scrolling sideways to the Status.
      // The writer in bold, then anyone else signing. A card somebody else
      // handed over says who handed it, and when.
      { key: 'from', label: 'From', cls: 'hc-wrap hc-w-from', filter: true, val: c => fromNames(c).join(', '), vals: c => fromNames(c),
        cell: c => {
          const names = fromNames(c), by = handedBy(c);
          return `<div class="cell-sub hc-from" title="${esc(names[0] || '')} writes this card"><b>${esc(names[0] || 'Someone')}</b>${names.length > 1 ? ', ' + esc(names.slice(1).join(', ')) : ''}</div>
            <div class="cell-sub hc-when">${by
              ? esc('assigned by ' + firstName(by) + (c.assignedAt ? ', ' + U().fmtRelative(c.assignedAt) : ''))
              : esc(U().fmtRelative(c.createdAt))}</div>`;
        } },
      { key: 'status', label: 'Status', filter: true, val: c => H.statusLabel(c.status),
        cell: c => {
          const nxt = H.statusLabel(H.nextStatus(c.status || 'listed'));
          return `<button type="button" class="chip hc-st ${esc(c.status || 'listed')}" data-action="hc-status" data-id="${esc(c.id)}"
            title="Click to mark it ${esc(nxt)}">${esc(H.statusLabel(c.status))}${c.status === 'mailed' ? ' ✓' : ''}</button>`;
        } },
      // Not drawn (it lives under From), but still the default sort: newest first.
      { key: 'added', label: 'Added', num: true, hidden: true, val: c => c.createdAt || 0 }
    ];
  }
  const shown = () => columns().filter(c => !c.hidden);
  const COL = (k) => columns().filter(c => c.key === k)[0];

  const suspects = () => HD().suspects();

  const QUICK = [
    { id: '', label: 'Everyone' },
    { id: 'mine', label: 'Mine' },
    { id: 'handed', label: 'Assigned to me' },
    { id: 'noaddr', label: 'Needs an address' },
    { id: 'open', label: 'Not mailed yet' },
    { id: 'dups', label: 'Possible duplicates' }
  ];

  function filtered() {
    const H = HD(), uid = viewer().id;
    let rows = H.all();
    if (st.quick === 'mine') rows = rows.filter(c => H.isMine(c, uid));
    if (st.quick === 'handed') rows = rows.filter(c => handedTo(c, uid));
    if (st.quick === 'noaddr') rows = rows.filter(c => !H.mailable(c.address));
    if (st.quick === 'open') rows = rows.filter(c => c.status !== 'mailed');
    if (st.quick === 'dups') { const s = suspects(); rows = rows.filter(c => s[c.id]); }
    const q = H.fold(st.q).trim();
    if (q) {
      const qd = q.replace(/\D/g, '');
      rows = rows.filter(c => {
        const hay = H.fold([c.name, c.email, H.addrLine(c.address), H.plain(c.why), c.followUpType, c.followUp,
          fromNames(c).join(' ')].join(' '));
        return hay.indexOf(q) >= 0 || (qd.length >= 3 && String(c.phone || '').replace(/\D/g, '').indexOf(qd) >= 0);
      });
    }
    return U().sheetApply(rows, columns(), st);
  }

  function bodyRows(rows, cols) {
    if (!rows.length) {
      const none = !HD().all().length;
      return `<tr class="no-rows"><td colspan="${cols.length}"><div class="empty" style="padding:34px 10px">
        <div class="ec">✉️</div>
        <h3>${none ? 'No one on the list yet' : 'Nobody matches'}</h3>
        <p>${none ? 'Add the first person you will write to.' : 'Try another filter, or Clear.'}</p>
        ${none ? '<button class="btn btn-gold btn-sm" data-action="hc-add" style="margin-top:10px">＋ Add a person</button>' : ''}
      </div></td></tr>`;
    }
    // In Select mode a click anywhere on the row picks it, as on Tasks.
    const picking = !!st.sel;
    return rows.map(c => `<tr class="cs-row${picking && st.sel[c.id] ? ' hc-picked' : ''}" data-action="${picking ? 'hc-sel' : 'hc-open'}" data-id="${esc(c.id)}">${cols.map(col =>
      `<td class="${[col.num ? 'num' : '', col.cls || ''].join(' ').trim()}">${col.cell ? col.cell(c) : esc(col.val(c))}</td>`).join('')}</tr>`).join('');
  }

  function tableHtml(rows) {
    const cols = shown();
    return `<div class="table-wrap hc-table"><table class="data"><thead>${U().sheetHead(cols, HD().all(), st, 'hc')}</thead>
      <tbody id="hc-tbody">${bodyRows(rows, cols)}</tbody></table></div>`;
  }

  function statsHtml() {
    const H = HD(), all = H.all(), uid = viewer().id;
    const by = (k) => all.filter(c => c.category === k).length;
    const mine = all.filter(c => H.isMine(c, uid)).length;
    const noaddr = all.filter(c => !H.mailable(c.address)).length;
    const mailed = all.filter(c => c.status === 'mailed').length;
    const stat = (label, value, sub, quick) => `<div class="stat${quick != null ? ' hc-stat-click' : ''}"${quick != null
      ? ` data-action="hc-quick" data-q="${quick}" title="Show these"` : ''}>
      <div class="label">${esc(label)}</div><div class="value num">${value}</div>
      <div class="delta" style="color:var(--muted);font-weight:500">${esc(sub)}</div></div>`;
    // COI only once there is one, so the line still fits the card. Each
    // number is held to its word, so a wrap never strands "1" from "COI".
    const parts = [plural(by('Client'), 'client'), by('Pipeline') + ' pipeline', plural(by('Prospect'), 'prospect')]
      .concat(by('COI') ? [by('COI') + ' COI'] : []).map(x => x.replace(' ', ' '));
    return stat('On the list', all.length, parts.join(' · '), '')
      + stat('Yours', mine, 'Yours to write, or signing', 'mine')
      + stat('Needs an address', noaddr, noaddr ? 'Cannot be mailed yet' : 'Every card can be mailed', 'noaddr')
      + stat('Mailed', mailed, all.length ? Math.round(mailed / all.length * 100) + '% of the list' : 'Nothing mailed yet', 'open');
  }

  // Who has added how many, for the partners running the campaign.
  function tallyHtml() {
    if (!isAdmin() || !RWG.data || !RWG.data.users) return '';
    const H = HD(), all = H.all();
    const team = RWG.data.users().filter(u => u.status === 'active')
      .map(u => ({ name: u.name || 'Someone', n: all.filter(c => H.isMine(c, u.id)).length }))
      .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
    if (!team.length) return '';
    return `<div class="hc-tally">By person: ${team.map(t =>
      `<span class="${t.n ? '' : 'zero'}">${esc(t.name.split(' ')[0])} <b>${t.n}</b></span>`).join(' · ')}</div>`;
  }

  // "Assigned to me" and "Possible duplicates" only show when they have
  // something in them, so the row stays short for everyone else.
  function quickHtml() {
    const dupN = Object.keys(suspects()).length;
    const uid = viewer().id;
    const handN = HD().all().filter(c => handedTo(c, uid)).length;
    const n = { dups: dupN, handed: handN };
    return QUICK.filter(q => n[q.id] == null || n[q.id] || st.quick === q.id).map(q =>
      `<button class="btn btn-sm ${st.quick === q.id ? 'btn-navy' : 'btn-ghost'}" data-action="hc-quick" data-q="${q.id}">${esc(q.label)}${n[q.id] ? ' · ' + n[q.id] : ''}</button>`).join('');
  }

  // Said on arrival, the way a task assigned to you lands on your list.
  function handedHtml() {
    const uid = viewer().id;
    const cards = HD().all().filter(c => handedTo(c, uid));
    if (!cards.length) return '';
    const who = cards.map(c => firstName(handedBy(c))).filter((x, i, a) => x && a.indexOf(x) === i);
    const left = cards.filter(c => (c.status || 'listed') === 'listed').length;
    const tail = left === cards.length ? ' to write.' : `. ${left ? left + ' still to write.' : 'All written.'}`;
    return `<div class="hc-handed">${U().icon('mail', 'ic-inline')}<span>${esc(andList(who) || 'A teammate')} assigned you ${plural(cards.length, 'card')}${tail}</span>
      ${st.quick === 'handed' ? '' : '<button class="btn btn-quiet btn-sm" data-action="hc-quick" data-q="handed">Show them</button>'}</div>`;
  }

  // The bar Select opens: pick cards, pick a person, assign.
  function selBarHtml() {
    if (!st.sel) return '';
    const picked = Object.keys(st.sel).filter(id => HD().card(id)).length;
    return `<div class="cs-bar hc-selbar" id="hc-selbar">
      <span class="cell-sub" style="font-weight:700">${picked} selected</span>
      <button class="btn btn-quiet btn-sm" data-action="hc-sel-all">All shown</button>
      <span class="hc-selbar-gap"></span>
      <label class="tb-word" for="hc-assign-to">Assign to</label>
      <select id="hc-assign-to"><option value="">Choose a person…</option>${teamOptions(st.assignTo)}</select>
      <button class="btn btn-navy btn-sm" data-action="hc-assign-sel" ${picked ? '' : 'disabled'}>Assign ${picked || ''} ${picked === 1 ? 'card' : 'cards'}</button>
      <span class="topbar-spacer"></span>
      <button class="btn btn-quiet btn-sm" data-action="hc-sel-off">Cancel</button>
    </div>`;
  }

  function screenHtml() {
    const H = HD();
    if (!H.isStarted()) return `<div class="empty" style="padding:60px"><div class="ec">⏳</div><h3>Opening the list…</h3></div>`;
    const err = H.error();
    const rows = filtered();
    return `
      <div class="card hc-intro">
        <div class="hc-intro-main">
          <h3>Holiday cards ${esc(H.season())}</h3>
          <p>Add the people you will handwrite a card to: our best clients, the prospects in our pipeline,
            people we know we can help, and the centers of influence who refer us. It is our first touchpoint of 2027, so say why they are getting
            a card and how you will follow up in January. Quality over quantity.</p>
          <div id="hc-handed-box">${handedHtml()}</div>
          <div id="hc-tally-box">${tallyHtml()}</div>
        </div>
        <div class="hc-intro-side">
          ${dueChip()}
          <button class="btn btn-gold" data-action="hc-add">＋ Add a person</button>
        </div>
      </div>
      ${err ? `<div class="card" style="border-color:rgba(178,58,72,.35);margin-bottom:14px">
        <p style="margin:0;font-size:13px;color:var(--bad)">Couldn't read the list: ${esc(err)}.
        If this says "permission", the security rule for <code>holiday_cards</code> has not been published yet.</p></div>` : ''}
      <div class="grid stats-row" id="hc-stats">${statsHtml()}</div>
      <div class="cs-bar">
        <input id="hc-search" class="cs-search hc-search" type="search" autocomplete="off" placeholder="Search the list…" value="${esc(st.q)}">
        <span class="cs-bar-row" id="hc-quick">${quickHtml()}</span>
        <span class="cell-sub" id="hc-count">${rows.length} of ${H.all().length}</span>
        <span class="chip-row" id="hc-chips">${U().sheetChips(columns(), st, 'hc')}</span>
        <span class="cs-bar-row hc-bar-end">
          <button class="btn btn-quiet btn-sm" data-action="hc-clear">Clear</button>
          ${st.sel ? '' : '<button class="btn btn-quiet btn-sm" data-action="hc-sel-on" title="Pick several cards and assign them to a teammate">Select</button>'}
          <button class="btn btn-ghost btn-sm" data-action="hc-export" title="Download what is showing, for printing labels or a mail merge">⬇ Export</button>
        </span>
      </div>
      ${selBarHtml()}
      <div id="hc-body">${tableHtml(rows)}</div>
      <p class="list-hint" style="padding-left:2px">Click a row to open the card. Anyone can fix an address, mark a card written or mailed,
        or assign it to a teammate. Only the person who added a card, or a partner, can take it off the list.</p>`;
  }

  // Repaint the moving parts and leave the search box (and its caret) alone.
  function refreshBody() {
    if (!$('hc-body')) return;
    const rows = filtered();
    const tb = $('hc-tbody');
    if (tb) tb.innerHTML = bodyRows(rows, shown());
    else $('hc-body').innerHTML = tableHtml(rows);
    const set = (id, html) => { const el = $(id); if (el) el.innerHTML = html; };
    set('hc-stats', statsHtml());
    set('hc-quick', quickHtml());
    set('hc-chips', U().sheetChips(columns(), st, 'hc'));
    // A card assigned to you while you are searching still says so.
    set('hc-handed-box', handedHtml());
    set('hc-tally-box', tallyHtml());
    const cnt = $('hc-count'); if (cnt) cnt.textContent = rows.length + ' of ' + HD().all().length;
    const sb = $('hc-selbar'); if (sb && st.sel) sb.outerHTML = selBarHtml();
  }

  /* A teammate's save lands as a snapshot. On this screen it repaints; while
     somebody is typing in the search box, only the table and the counts
     move, because a full repaint would take the box away from under them.
     An open add window re-checks its duplicates, because the person you are
     typing may have just been added by someone else. */
  function onData() {
    if (!RWG.app || !RWG.app.state || RWG.app.state.view !== 'holiday') return;
    const a = document.activeElement;
    if (a && a.id === 'hc-search') refreshBody();
    else RWG.app.renderMain();
    if (st.form) paintDups();
  }

  // ── the add / edit window ──────────────────────────────────
  const mount = () => $('modal-mount');
  const closeForm = () => { const m = mount(); if (m) m.innerHTML = ''; st.form = null; };

  function linkLabel(f) {
    const H = RWG.hh && RWG.hh.isStarted() ? RWG.hh : null;
    if (f.contactId && H) {
      const c = H.contact(f.contactId);
      if (c) {
        const hh = c.householdId ? H.household(c.householdId) : null;
        return 'Linked to ' + (H.contactName(c) || 'a person') + ' in the CRM' + (hh ? ' · ' + hh.name : '');
      }
      return 'Linked to a person in the CRM';
    }
    if (f.leadId) {
      const l = RWG.data && RWG.data.leadsRaw ? RWG.data.leadsRaw().find(x => x.id === f.leadId) : null;
      return 'Linked to ' + (l ? RWG.data.fullName(l) : 'a lead') + ' in Leads';
    }
    return '';
  }

  /* What goes into the notes editor. A note written in it is HTML already.
     One typed in the old plain box is text, and its line breaks become <br>
     here, or the editor would run its lines together. */
  function editorValue(s) {
    s = String(s == null ? '' : s);
    return /<[a-z][^>]*>/i.test(s) ? s : esc(s).replace(/\r?\n/g, '<br>');
  }

  /* `c` is a card being edited, or a draft (no id) being put back after a
     save that failed, so nothing typed is ever lost to a refused write. */
  function openForm(c, errMsg) {
    const H = HD(), v = c || {};
    const editing = !!v.id;
    const a = H.normAddr(v.address) || {};
    st.form = {
      id: editing ? v.id : null,
      contactId: v.contactId || null, householdId: v.householdId || null, leadId: v.leadId || null,
      // Matches the card already had when it was opened are known, and do
      // not stop an edit. Only a NEW match has to be dealt with.
      baseline: editing ? H.matches(v, v.id).map(x => x.card.id) : [],
      ack: false, ackKey: ''
    };
    const val = (s) => esc(s == null ? '' : s);
    const fg = (label, inner, hint) => `<div class="field-group"><label class="lbl">${label}</label>${inner}${hint ? `<div class="hint">${hint}</div>` : ''}</div>`;
    const catOpts = H.CATEGORIES.map(k => `<option value="${k}" ${(v.category || '') === k ? 'selected' : ''}>${k} · ${H.CATEGORY_HINT[k]}</option>`).join('');
    const fuOpts = ['<option value="">Choose one…</option>'].concat(H.FOLLOWUPS.map(k =>
      `<option ${v.followUpType === k ? 'selected' : ''}>${k}</option>`)).join('');

    // Who writes it: the card's writer when editing, you on a new card
    // (or whoever a draft put back after a refused save had chosen).
    const writer = editing ? H.owner(v) : (v.assignedTo || me().id);
    const handed = editing ? handedBy(v) : '';
    const also = fromNames(v).slice(1);
    const meta = editing
      ? `Added by ${esc(userName(v.addedBy, v.addedByName))}, ${esc(U().fmtRelative(v.createdAt))}`
        + (writer !== v.addedBy || handed
          ? `. Assigned to ${esc(userName(writer, v.assignedToName))}${handed ? ' by ' + esc(handed) : ''}${v.assignedAt ? ', ' + esc(U().fmtRelative(v.assignedAt)) : ''}`
          : '')
        + (also.length ? `. Also signing: ${esc(andList(also))}` : '')
        + (v.updatedByName && v.updatedAt && v.updatedAt !== v.createdAt ? `. Last changed by ${esc(v.updatedByName)}, ${esc(U().fmtRelative(v.updatedAt))}` : '')
        + '.'
      : 'Start with the name. If they are already in the CRM, pick them and the address fills itself in.';

    // The writer does not "sign too": it is already their card. Anyone
    // else can add their name, or take it off again.
    const signed = editing && HD().isMine(v, me().id);
    const isWriter = editing && writer === me().id;
    const signBtn = editing && !isWriter
      ? `<button class="btn btn-ghost" data-action="hc-cosign" data-id="${val(v.id)}" data-on="${signed ? '0' : '1'}">${signed ? 'Take my name off' : '✍ Sign this card too'}</button>`
      : '';
    const delBtn = editing && canDelete(v)
      ? `<button class="btn btn-quiet" data-action="hc-delete" data-id="${val(v.id)}">Take off the list</button>` : '';

    mount().innerHTML = `
      <div class="scrim" data-action="close-modal"></div>
      <div class="modal-card modal-lg" role="dialog" aria-label="${editing ? 'Holiday card' : 'Add a person to the holiday card list'}">
        <div class="modal-head"><h2>${editing ? esc(v.name || 'Holiday card') : 'Add a person'}</h2><p>${meta}</p></div>
        <div class="modal-body">
          ${fg('Name, as it goes on the envelope',
            `<div class="pick hc-name-wrap">
              <input id="hc-name" type="text" autocomplete="off" spellcheck="false" value="${val(v.name)}"
                placeholder="Type a name to search the CRM" aria-autocomplete="list" aria-controls="hc-suggest">
              <div class="pick-menu hc-suggest" id="hc-suggest" role="listbox" hidden></div>
            </div><div id="hc-link"></div>`)}
          <div id="hc-dups"></div>
          <div class="field-row">
            ${fg('Category', `<select id="hc-category">${catOpts}</select>`)}
            ${fg('Assigned to', `<select id="hc-assignee">${teamOptions(writer, v.assignedToName || v.addedByName)}</select>`,
              'They write the card and make the 2027 follow-up. It shows under Mine on their screen.')}
          </div>
          <div class="field-row">
            ${fg('Email', `<input id="hc-email" type="email" autocomplete="off" value="${val(v.email)}">`)}
            ${fg('Phone', `<input id="hc-phone" type="tel" autocomplete="off" value="${val(v.phone)}">`)}
          </div>
          <div class="field-group"><label class="lbl">Mailing address <span class="hc-opt">if known</span></label>
            <div class="hc-addr">
              <input id="hc-line1" type="text" autocomplete="off" placeholder="Street" value="${val(a.line1)}">
              <input id="hc-line2" type="text" autocomplete="off" placeholder="Apt, suite, unit" value="${val(a.line2)}">
            </div>
            <div class="hc-addr3">
              <input id="hc-city" type="text" autocomplete="off" placeholder="City" value="${val(a.city)}">
              <input id="hc-state" type="text" autocomplete="off" maxlength="2" placeholder="FL" value="${val(a.state)}" class="hc-state">
              <input id="hc-zip" type="text" autocomplete="off" inputmode="numeric" maxlength="10" placeholder="ZIP" value="${val(a.zip)}">
            </div>
          </div>
          ${fg('Why they are getting a card, and notes',
            U().noteEditor({ id: 'hc-why', value: editorValue(v.why), minHeight: '96px',
              placeholder: 'What you would write to them, and why them. For example: closed their Roth conversion in June, and their daughter starts college next fall.' }),
            'Insert date stamps the date, the time and your name, the same as on a task.')}
          <div class="field-row hc-fu-row">
            ${fg('Follow-up for 2027', `<select id="hc-futype">${fuOpts}</select>`)}
            ${fg('The idea', `<input id="hc-fu" type="text" autocomplete="off" value="${val(v.followUp)}" placeholder="Book their review the week of Jan 12">`)}
          </div>
          <p class="gate-error" id="hc-err">${errMsg ? esc(errMsg) : ''}</p>
        </div>
        <div class="modal-foot">
          ${delBtn}${signBtn}
          <span class="topbar-spacer"></span>
          <button class="btn btn-quiet" data-action="close-modal">Cancel</button>
          <button class="btn btn-gold" data-action="hc-save" id="hc-save">${editing ? 'Save' : 'Add to the list'}</button>
        </div>
      </div>`;
    paintLink();
    paintDups();
    if (!editing) { const n = $('hc-name'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }
  }

  function collect() {
    const g = (id) => { const el = $(id); return el ? el.value.trim() : ''; };
    const address = { line1: g('hc-line1'), line2: g('hc-line2'), city: g('hc-city'), state: g('hc-state'), zip: g('hc-zip') };
    const f = st.form || {};
    return {
      name: g('hc-name'), category: g('hc-category'), email: g('hc-email'), phone: g('hc-phone'),
      // A state on its own is not an address, it is the placeholder's echo.
      address: (address.line1 || address.city || address.zip) ? address : null,
      why: $('hc-why') ? U().noteRead('hc-why') : '', followUpType: g('hc-futype'), followUp: g('hc-fu'),
      assignedTo: g('hc-assignee') || null,
      contactId: f.contactId || null, householdId: f.householdId || null, leadId: f.leadId || null
    };
  }

  function paintLink() {
    const box = $('hc-link'); if (!box || !st.form) return;
    const t = linkLabel(st.form);
    box.innerHTML = t ? `<span class="hc-link">${esc(t)}<button type="button" class="chip-x" data-action="hc-unlink" title="Not this person">✕</button></span>` : '';
  }

  /* What stands between this card and the list: matches nobody has
     answered for yet. A block cannot be answered, only signed. */
  function verdict(m) {
    const fresh = m.filter(x => st.form.baseline.indexOf(x.card.id) < 0);
    const block = fresh.some(x => x.block);
    return { fresh: fresh, block: block, needAck: !block && fresh.length > 0 };
  }

  function paintDups() {
    const box = $('hc-dups'); if (!box || !st.form) return;
    const m = HD().matches(collect(), st.form.id);
    const key = m.map(x => x.card.id).join(',');
    if (key !== st.form.ackKey) { st.form.ackKey = key; st.form.ack = false; }
    if (!m.length) { box.innerHTML = ''; return; }
    const v = verdict(m), uid = me().id;
    const rows = m.slice(0, 3).map(x => {
      const c = x.card, known = st.form.baseline.indexOf(c.id) >= 0;
      const mine = HD().isMine(c, uid);
      const act = mine
        ? '<span class="cell-sub">You are already signing this card.</span>'
        : `<button type="button" class="btn btn-gold btn-sm" data-action="hc-cosign-from-form" data-id="${esc(c.id)}">✍ Sign this card too</button>`;
      return `<div class="hc-dup ${known ? 'seen' : (x.block ? 'block' : 'warn')}">
        <div class="hc-dup-t"><b>${esc(c.name)}</b> is already on the list, from ${esc(andList(fromNames(c)))}.</div>
        <div class="cell-sub">${esc(c.category || '')} · ${esc(HD().addrLine(c.address) || 'no address yet')}</div>
        <div class="cell-sub hc-dup-on">Matched on ${esc(andList(x.why))}</div>
        ${c.why ? `<div class="cell-sub hc-dup-why">“${esc(clip(HD().plain(c.why), 160))}”</div>` : ''}
        <div class="hc-dup-acts">${act}<button type="button" class="btn btn-quiet btn-sm" data-action="hc-open-other" data-id="${esc(c.id)}">Open their card</button></div>
      </div>`;
    }).join('') + (m.length > 3 ? `<p class="cell-sub" style="margin:0 0 10px">and ${m.length - 3} more.</p>` : '');
    const foot = v.block
      ? '<p class="hc-dup-note">One card per person. Sign theirs instead, and open it to add anything you know, like the address.</p>'
      : v.needAck
        ? `<label class="hc-ack"><input type="checkbox" id="hc-ack" ${st.form.ack ? 'checked' : ''}> This is a different person, and they should get a card of their own</label>`
        : '';
    box.innerHTML = rows + foot;
  }

  // ── looking the name up in the CRM ─────────────────────────
  function lookup(q) {
    const H = HD();
    const qt = H.fold(q).split(/\s+/).filter(Boolean);
    if (!qt.length || q.trim().length < 2) return [];
    const hit = (hay) => {
      const words = H.fold(hay).split(/[^a-z0-9]+/).filter(Boolean);
      return qt.every(t => words.some(w => w.indexOf(t) === 0));
    };
    const onList = (f) => {
      const m = H.matches(f, st.form && st.form.id).filter(x => x.block || x.why.indexOf('name') >= 0);
      return m.length ? 'Already getting a card from ' + andList(fromNames(m[0].card)) : '';
    };
    const out = [];
    const B = RWG.hh && RWG.hh.isStarted() ? RWG.hh : null;
    if (B) {
      const people = B.contacts().filter(c => hit(B.contactName(c) + ' ' + (c.preferredName || '')))
        .sort((a, b) => B.contactName(a).localeCompare(B.contactName(b)));
      people.slice(0, 6).forEach(c => {
        const hh = c.householdId ? B.household(c.householdId) : null;
        const has = !!B.addressFor(c).addr;
        const em = (B.emailsOf(c)[0] || {}).v || '', ph = (B.phonesOf(c)[0] || {}).v || '';
        out.push({ group: 'People in the CRM', kind: 'contact', id: c.id,
          label: B.spokenName(c) || B.contactName(c) || '(no name)',
          sub: [hh ? hh.name : '', c.contactType || '', has ? 'address on file' : 'no address on file'].filter(Boolean).join(' · '),
          warn: onList({ contactId: c.id, email: em, phone: ph, name: B.contactName(c) }) });
      });
      if (people.length > 6) out.push({ more: people.length - 6 });
    }
    const D = RWG.data;
    if (D && D.leadsRaw) {
      const leads = D.leadsRaw().filter(l => hit(D.fullName(l)))
        .sort((a, b) => D.fullName(a).localeCompare(D.fullName(b)));
      leads.slice(0, 4).forEach(l => out.push({ group: isAdmin() ? 'Leads' : 'Your leads', kind: 'lead', id: l.id,
        label: D.fullName(l) || '(no name)',
        sub: [l.stage || '', l.employer || '', 'no address in Leads'].filter(Boolean).join(' · '),
        warn: onList({ email: l.email, phone: l.phone, name: D.fullName(l) }) }));
      if (leads.length > 4) out.push({ more: leads.length - 4 });
    }
    return out;
  }

  let sugAt = -1;
  function paintSuggest() {
    const box = $('hc-name'), menu = $('hc-suggest'); if (!box || !menu || !st.form) return;
    // Once a person is picked the box is just their name; typing "& Mary"
    // after it should not keep offering the book.
    const rows = (st.form.contactId || st.form.leadId) ? [] : lookup(box.value);
    if (!rows.length) { menu.hidden = true; menu.innerHTML = ''; sugAt = -1; return; }
    let last = '', html = '';
    rows.forEach(r => {
      if (r.more) { html += `<div class="pick-more">${r.more} more, keep typing</div>`; return; }
      if (r.group !== last) { html += `<div class="pick-head">${esc(r.group)}</div>`; last = r.group; }
      html += `<button type="button" class="pick-row" data-action="hc-pick" data-kind="${r.kind}" data-id="${esc(r.id)}" role="option">
        <span class="t">${esc(r.label)}</span>
        <span class="s">${esc(r.sub)}</span>${r.warn ? `<span class="s hc-sug-warn">${esc(r.warn)}</span>` : ''}</button>`;
    });
    html += '<div class="pick-more">Not here? Keep typing their name and fill in the rest.</div>';
    menu.innerHTML = html;
    menu.hidden = false;
    sugAt = -1;
  }
  function hideSuggest() { const m = $('hc-suggest'); if (m) { m.hidden = true; m.innerHTML = ''; } sugAt = -1; }

  function guessCategory(contactType, contactId, householdId) {
    if (contactType === 'Client' || contactType === 'Past Client') return 'Client';
    const SD = RWG.scorecardData;
    if (SD && SD.isStarted && SD.isStarted()) {
      const open = SD.cases().some(x => (x.contactId === contactId || (householdId && x.householdId === householdId))
        && !x.closedAt && x.state !== 'Lost');
      if (open) return 'Pipeline';
    }
    if (contactType === 'COI') return 'COI';
    if (contactType === 'Prospect') return 'Prospect';
    return '';
  }

  // Fill from the CRM. The book's value wins where it has one; where it is
  // blank, whatever was already typed stays.
  function pick(kind, id) {
    const set = (fid, v) => { const el = $(fid); if (el && v) el.value = v; };
    let cat = '';
    if (kind === 'contact') {
      const B = RWG.hh, c = B && B.contact(id); if (!c) return;
      const ad = B.addressFor(c).addr || {};
      set('hc-name', B.spokenName(c) || B.contactName(c));
      set('hc-email', (B.emailsOf(c)[0] || {}).v);
      set('hc-phone', (B.phonesOf(c)[0] || {}).v);
      if (ad.line1 || ad.city || ad.zip) {
        ['line1', 'line2', 'city', 'state', 'zip'].forEach(k => { const el = $('hc-' + k); if (el) el.value = ad[k] || ''; });
      }
      st.form.contactId = c.id; st.form.householdId = c.householdId || null; st.form.leadId = c.leadId || null;
      cat = guessCategory(c.contactType, c.id, c.householdId);
    } else {
      const D = RWG.data, l = D && D.leadsRaw ? D.leadsRaw().find(x => x.id === id) : null; if (!l) return;
      set('hc-name', D.fullName(l));
      set('hc-email', l.email);
      set('hc-phone', l.phone);
      st.form.leadId = l.id;
      cat = ['Appointment Set', 'Appointment Kept', 'Opportunity Opened'].indexOf(l.stage) >= 0 ? 'Pipeline' : 'Prospect';
    }
    if (cat) set('hc-category', cat);
    hideSuggest();
    paintLink();
    paintDups();
    const next = $('hc-line1');
    if (next && !next.value) next.focus();
    else { const w = $('hc-why'); if (w) w.focus(); }
  }

  // Keyboard for the name lookup: arrows move, Enter picks, Escape closes
  // the list before it closes the window.
  document.addEventListener('keydown', (e) => {
    if (!e.target || e.target.id !== 'hc-name') return;
    const menu = $('hc-suggest');
    if (!menu || menu.hidden) return;
    const rows = menu.querySelectorAll('.pick-row');
    if (!rows.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      sugAt = e.key === 'ArrowDown' ? Math.min(rows.length - 1, sugAt + 1) : Math.max(0, sugAt - 1);
      rows.forEach((r, i) => r.classList.toggle('is-on', i === sugAt));
      rows[sugAt].scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && sugAt >= 0) {
      e.preventDefault();
      pick(rows[sugAt].dataset.kind, rows[sugAt].dataset.id);
    } else if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation();
      hideSuggest();
    }
  }, true);
  // Moving on to another field puts the list away.
  document.addEventListener('focusin', (e) => {
    const t = e.target;
    if (!t || !t.closest || !$('hc-suggest')) return;
    if (t.id === 'hc-name' || t.closest('#hc-suggest')) return;
    hideSuggest();
  });

  function failMsg(e) {
    const m = (e && e.message) || 'unknown error';
    return /permission|insufficient/i.test(m)
      ? 'The CRM refused the save: the holiday card rule has not been published yet. Tell Carlos.'
      : 'Could not save: ' + m;
  }

  function submit() {
    if (!st.form) return;
    const H = HD(), f = collect(), errEl = $('hc-err');
    const say = (m) => { if (errEl) errEl.textContent = m; return false; };
    if (f.name.length < 2) return say('Add their name, the way it goes on the envelope.');
    if (f.email && !H.emailKey(f.email)) return say('That email does not look complete.');
    if (f.address && f.address.zip && !/^\d{5}(-?\d{4})?$/.test(f.address.zip)) return say('The ZIP should be 5 digits.');
    if (f.address && f.address.state && !/^[A-Za-z]{2}$/.test(f.address.state)) return say('Use the two-letter state, like FL.');
    if (!f.why) return say('Add a line on why they are getting a card. It is what you will write from.');
    if (f.why.length > H.WHY_MAX) return say('The notes are too long to save. Trim the oldest entries a little.');
    const v = verdict(H.matches(f, st.form.id));
    if (v.block) return say('They are already on the list. Sign that card instead of adding a second one.');
    if (v.needAck && !st.form.ack) return say('Tick the box if this really is a different person, or sign the card that is already there.');

    const id = st.form.id;
    // The tick is remembered as an answer, so the partners' "Possible
    // duplicates" shows only the pairs nobody has spoken for.
    const before = id ? (H.card(id) || {}).notDupOf || [] : [];
    f.notDupOf = before.concat(v.needAck ? v.fresh.map(x => x.card.id) : [])
      .filter((x, i, a) => a.indexOf(x) === i);
    const draft = Object.assign({}, id ? H.card(id) : {}, f);
    // Said in the toast when the card changes hands, so whoever assigned it
    // sees it went where they meant.
    const was = id ? H.owner(H.card(id)) : me().id;
    const to = f.assignedTo && f.assignedTo !== was ? userName(f.assignedTo) : '';
    closeForm();
    const job = id ? H.save(id, f) : H.add(f);
    // Said once the CRM has it, not before: a "Saved" that turns out to be
    // a refusal two seconds later is worse than a short wait for the word.
    job.then(() => U().toast(id
      ? (to ? `Saved. ${firstName(to)} writes this card now` : 'Saved')
      : f.name + ' is on the list' + (to ? `, assigned to ${firstName(to)}` : ''), true)).catch(e => {
      // Put the window back exactly as it was, with the reason, rather
      // than let what they typed disappear with the refused write.
      openForm(draft, failMsg(e));
    });
  }

  function exportCsv() {
    const H = HD(), rows = filtered();
    if (!rows.length) { U().toast('Nothing to export'); return; }
    const head = ['Name', 'Category', 'Address line 1', 'Address line 2', 'City', 'State', 'ZIP', 'Email', 'Phone',
      'Why they are getting a card, and notes', '2027 follow-up', 'Follow-up idea', 'Assigned to', 'Also signing', 'Added by',
      'Status', 'Added on'];
    const data = rows.map(c => {
      const a = H.normAddr(c.address) || {};
      const names = fromNames(c);
      return [c.name, c.category, a.line1 || '', a.line2 || '', a.city || '', a.state || '', a.zip || '',
        c.email || '', c.phone || '', H.plain(c.why), c.followUpType || '', c.followUp || '',
        names[0] || '', names.slice(1).join(', '), userName(c.addedBy, c.addedByName), H.statusLabel(c.status),
        c.createdAt ? new Date(c.createdAt).toLocaleDateString('en-US') : ''];
    });
    U().downloadCSV(`RWG_holiday_cards_${H.season()}_${rows.length}_${U().stampName()}.csv`, U().toCSV([head].concat(data)));
  }

  function colfRepaint(k) {
    const th = document.querySelector('.th-filter[data-col="' + k + '"]');
    if (th && th.classList) th.classList.toggle('on', !!(st.colf[k] || []).length);
    refreshBody();
  }

  RWG.modules.register({
    id: 'holiday',
    title: 'Holiday Cards',
    enabled: true,
    roles: ['admin', 'agent'],
    nav: [{ view: 'holiday', label: 'Holiday Cards', icon: 'mail', badge: navBadge }],
    meta: { holiday: { t: 'Holiday Cards', s: 'Who we are writing to this season, and how we follow up in 2027' } },
    state: st,

    // Called after every paint of this view, so everything here is guarded.
    onEnter() {
      const u = RWG.auth.currentUser();
      if (!HD().isStarted()) HD().init(u, onData);
      // The book, for the name lookup and the household check.
      if (RWG.hh && !RWG.hh.isStarted()) RWG.hh.init(u, RWG.app.renderMain);
      markSeen();
    },

    onInput(e, s) {
      const id = e.target && e.target.id;
      if (id === 'hc-search') { s.q = e.target.value; refreshBody(); return; }
      if (!s.form) return;
      if (id === 'hc-name') paintSuggest();
      if (/^hc-(name|email|phone|line1|line2|city|state|zip)$/.test(id || '')) paintDups();
    },

    onChange(e, s) {
      const t = e.target;
      if (t.id === 'hc-ack' && s.form) { s.form.ack = !!t.checked; const er = $('hc-err'); if (er) er.textContent = ''; return; }
      if (t.id === 'hc-assign-to') { s.assignTo = t.value || ''; return; }
      if (t.dataset && t.dataset.colf) {
        U().sheetTick(s, t.dataset.colf, t.dataset.val, t.checked);
        colfRepaint(t.dataset.colf);
      }
    },

    actions: {
      'hc-add': () => openForm(null),
      'hc-open': (el) => { const c = HD().card(el.dataset.id); if (c) openForm(c); },
      'hc-open-other': (el) => { const c = HD().card(el.dataset.id); if (c) openForm(c); },
      'hc-save': () => submit(),
      'hc-pick': (el) => pick(el.dataset.kind, el.dataset.id),
      'hc-unlink': () => {
        if (!st.form) return;
        st.form.contactId = null; st.form.householdId = null; st.form.leadId = null;
        paintLink(); paintDups();
        const n = $('hc-name'); if (n) { n.focus(); paintSuggest(); }
      },

      'hc-status': (el) => {
        const c = HD().card(el.dataset.id); if (!c) return;
        HD().setStatus(c.id, HD().nextStatus(c.status || 'listed')).catch(e => U().toast(failMsg(e)));
      },

      'hc-cosign': (el) => {
        const c = HD().card(el.dataset.id); if (!c) return;
        const on = el.dataset.on === '1';
        closeForm();
        HD().cosign(c.id, on)
          .then(() => U().toast(on ? `You are signing ${c.name}'s card` : `Your name is off ${c.name}'s card`, true))
          .catch(e => U().toast(failMsg(e)));
      },
      'hc-cosign-from-form': (el) => {
        const c = HD().card(el.dataset.id); if (!c) return;
        const with_ = andList(fromNames(c));
        closeForm();
        HD().cosign(c.id, true)
          .then(() => U().toast(`You are on ${c.name}'s card with ${with_}`, true))
          .catch(e => U().toast(failMsg(e)));
      },

      'hc-delete': (el) => {
        const c = HD().card(el.dataset.id); if (!c) return;
        if (!confirm(`Take ${c.name || 'this card'} off the list?\n\nA partner can bring it back from the Trash.`)) return;
        closeForm();
        HD().remove(c.id)
          .then(() => U().toast(`${c.name} is off the list`))
          .catch(e => U().toast(failMsg(e)));
      },

      // A full repaint: the banner's "Show them" lives outside the table.
      'hc-quick': (el, e, s) => { s.quick = el.dataset.q || ''; RWG.app.renderMain(); },
      'hc-clear': (el, e, s) => { s.q = ''; s.quick = ''; s.colf = {}; RWG.app.renderMain(); },

      // ── Select, then Assign to: the Tasks pattern ──
      'hc-sel-on': (el, e, s) => { s.sel = {}; RWG.app.renderMain(); },
      'hc-sel-off': (el, e, s) => { s.sel = null; s.assignTo = ''; RWG.app.renderMain(); },
      'hc-sel': (el, e, s) => {
        if (!s.sel) return;
        const id = el.dataset.id;
        if (s.sel[id]) delete s.sel[id]; else s.sel[id] = 1;
        RWG.app.renderMain();
      },
      // What is on the screen, after every filter, and nothing else.
      'hc-sel-all': (el, e, s) => {
        if (!s.sel) return;
        filtered().forEach(c => { s.sel[c.id] = 1; });
        RWG.app.renderMain();
      },
      'hc-assign-sel': (el, e, s) => {
        if (!s.sel) return;
        const pickEl = $('hc-assign-to');
        const uid = (pickEl && pickEl.value) || s.assignTo;
        if (!uid) { U().toast('Choose who they go to'); return; }
        const ids = Object.keys(s.sel).filter(id => HD().card(id));
        if (!ids.length) { U().toast('Tick the cards first'); return; }
        const name = firstName(userName(uid));
        const already = ids.filter(id => HD().owner(HD().card(id)) === uid).length;
        s.sel = null; s.assignTo = '';
        HD().assignMany(ids, uid)
          .then(n => U().toast(n
            ? `${plural(n, 'card')} assigned to ${name}${already ? ` (${already} ${already === 1 ? 'was' : 'were'} already theirs)` : ''}`
            : `${ids.length === 1 ? 'That card was' : 'Those cards were'} already ${name}'s`, true))
          .catch(err => U().toast(failMsg(err)));
        RWG.app.renderMain();   // the cache already moved; paint now, settle later
      },
      'hc-export': () => exportCsv(),

      'hc-sort': (el, e, s) => { U().sheetSort(s, columns(), el.dataset.key); RWG.app.renderMain(); },
      'hc-popsort': (el, e, s) => { s.sortKey = el.dataset.key; s.sortDir = el.dataset.dir; RWG.app.renderMain(); },
      'hc-colf-all': (el, e, s) => {
        const k = el.dataset.col;
        s.colf[k] = U().sheetValues(HD().all(), COL(k));
        document.querySelectorAll('input[data-colf="' + k + '"]').forEach(cb => { cb.checked = true; });
        colfRepaint(k);
      },
      'hc-colf-clear': (el, e, s) => {
        const k = el.dataset.col;
        delete s.colf[k];
        document.querySelectorAll('input[data-colf="' + k + '"]').forEach(cb => { cb.checked = false; });
        colfRepaint(k);
      }
    },

    render() { return screenHtml(); }
  });
})();
