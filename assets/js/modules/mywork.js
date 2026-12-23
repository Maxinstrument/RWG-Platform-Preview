/* ============================================================
   RWG Platform — Tasks

   The screen everyone opens first. One list, everything you owe,
   grouped by WHEN — not by which record produced it. A task, a
   workflow step and a service request all land here, because at
   8am the question is what to do next, not which system it came
   from.

   The filter bar reads as a sentence — "Filtering by Upcoming
   work assigned to Maryurie in category Underwriting" — so the
   state of the screen is legible without decoding four dropdowns.

   Right rail: today's lead follow-ups (callbacks + appointments),
   key dates ahead (birthdays), and cases going quiet.

   Tasks can be created from here or from any household ("＋ Task"
   there routes to this module's action — actions are global).
   ============================================================ */
window.RWG = window.RWG || {};

(function () {
  const T = () => RWG.tasks;
  const H = () => RWG.hh;
  const SD = () => RWG.scorecardData;
  const SC = () => RWG.scorecard;
  const D = () => RWG.data;
  const U = () => RWG.ui;
  const esc = (s) => U().esc(s);
  const dayMs = 86400000;

  // who: 'me' | 'all' | a uid.  Everything stays visible either way.
  // sel: null = the ordinary list; {} = select mode, ids → 1 while picking.
  // chain: show the workflow steps that are waiting on an earlier step.
  const st = { who: 'me', when: 'upcoming', kind: 'all', cat: '', sel: null, moveTo: '', chain: false };

  /* Which day groups are folded shut. Kept on the device, not the record:
     it is how one person likes to read the screen, not something about the
     firm. Future starts shut — it is the group that answers "not now", and
     a morning list should open on what is now.

     No date used to start shut beside it, on the same reasoning. It does
     not any more (30 Aug '26). Every window now refuses to save a task
     without a date, so this group should sit empty — and that is exactly
     why it stays open. It is the check on the rule rather than a place to
     put work: anything that appears in it got past a gate, whether that is
     a legacy row or a future caller that forgot, and a group folded shut
     is the one place nobody would look. Empty, it costs a heading; not
     empty, it is telling you something. Anyone who disagrees can fold it,
     and the choice sticks. */
  /* Key bumped with the change. The old default was written into everyone's
     storage the first time they folded ANY group — saveFold persists the
     whole object — so a person who once collapsed Future is carrying a
     `nodate: 1` they never chose, and reading it back would reinstate the
     drawer for exactly the people who use the screen most. A new key starts
     everybody on the new default; fold it again and that choice is yours. */
  const FOLD_KEY = 'rwg.tasks.folded.v2';
  let folded = { later: 1 };
  try {
    const saved = localStorage.getItem(FOLD_KEY);
    if (saved) folded = JSON.parse(saved) || {};
  } catch (e) {}
  function saveFold() { try { localStorage.setItem(FOLD_KEY, JSON.stringify(folded)); } catch (e) {} }
  // Deleting is a partner power, like everywhere else in the app — and it
  // is a move to the Trash, never an erasure.
  const canDelete = () => RWG.auth.isAdmin && RWG.auth.isAdmin()
    && (!RWG.app.effectiveRole || RWG.app.effectiveRole() === 'admin');

  const WHEN = [
    { id: 'upcoming', label: 'Upcoming' },
    { id: 'overdue', label: 'Overdue' },
    { id: 'today', label: 'Due today' },
    { id: 'week', label: 'This week' },
    { id: 'completed', label: 'Completed' },
    { id: 'all', label: 'Everything' }
  ];
  const KINDS = [
    { id: 'all', label: 'All work' },
    { id: 'task', label: 'Tasks' },
    { id: 'workflow', label: 'Workflow steps' },
    { id: 'service', label: 'Service requests' }
  ];

  // ── the task modal (add + edit) ───────────────────────────
  // A task opened while another window is up (the opportunity window,
  // mostly) stacks on layer 2 instead of replacing it: close or save the
  // task and the window underneath is still there, edits and all.
  const mount = () => {
    const m1 = document.getElementById('modal-mount');
    const m2 = document.getElementById('modal-mount-2');
    if (m2 && m1 && m1.firstElementChild) return m2;
    return m1;
  };
  /* mount() answers "where should this OPEN". Asking it again on the way
     out returns the wrong layer: by then layer 1 holds the task modal
     itself, so the answer flips to layer 2 and the clear lands on an
     empty div while the window stays on screen. Closing is its own
     question — peel whichever layer is actually on top. */
  const closeTop = () => {
    const m2 = document.getElementById('modal-mount-2');
    if (m2 && (m2.firstElementChild || m2.innerHTML)) { m2.innerHTML = ''; return; }
    const m1 = document.getElementById('modal-mount');
    if (m1) m1.innerHTML = '';
  };
  const g = (id) => { const el = document.getElementById(id); return el ? el.value : ''; };

  /* ── "Related to": one box, three kinds of record ─────────
     A task is about a person, an opportunity, or (rarely) a whole family.
     Three dependent dropdowns would be three chances to leave it half-set,
     and one dropdown holding the entire book is a list you scroll rather
     than a question you answer — so it is the shared record picker: type
     a few letters, or make the record you meant right there.

     The pointer survives the task being closed, which is what lets a
     contact's history show work that finished months ago. */
  const REL_TYPES = ['contact', 'case', 'household'];

  /* The Category select's options, in one place, because two things build
     them now: opening the window, and the ＋ repainting it after somebody
     adds a word. "— none —", then any word this task wears that has since
     left the firm's list, then the list itself. The off-list word is
     carried so opening and saving a task cannot quietly erase what it was
     filed under — Settings promises that removing a category never edits a
     task, and this is where that promise is actually kept. */
  let catKeep = null;
  function catOptions(selCat, keep) {
    const cats = T().categories();
    const extras = [];
    [keep, selCat].forEach(w => {
      if (w && cats.indexOf(w) < 0 && extras.indexOf(w) < 0) extras.push(w);
    });
    return ['<option value="">— none —</option>']
      .concat(extras.map(w =>
        `<option value="${esc(w)}" ${w === selCat ? 'selected' : ''}>${esc(w)} (retired)</option>`))
      .concat(cats.map(c =>
        `<option value="${esc(c)}" ${c === selCat ? 'selected' : ''}>${esc(c)}</option>`)).join('');
  }

  function taskModal(t, preset) {
    preset = preset || {};
    const v = (k, dflt) => t && t[k] != null ? t[k] : (preset[k] != null ? preset[k] : dflt);
    const me = RWG.auth.currentUser();
    const users = D().users().filter(u => u.status === 'active');
    const list = users.length ? users : [me];
    const selUid = v('assigneeUid', me.id);
    const assigneeOpts = list.map(u => `<option value="${esc(u.id)}" ${u.id === selUid ? 'selected' : ''}>${esc(u.name)}</option>`).join('');
    const relType = v('relatedType', null), relId = v('relatedId', null);
    const selCat = v('category', '');
    // A task filed under a category that has since left the list keeps its
    // word — see catOptions(). catKeep remembers it for the life of this
    // window, because adding a category repaints the select and the promise
    // Settings makes ("removing one never edits a task") has to survive that.
    catKeep = selCat && T().categories().indexOf(selCat) < 0 ? selCat : null;
    const catOpts = catOptions(selCat);
    const selPri = v('priority', 'none');
    const priOpts = T().PRIORITIES.map(p =>
      `<option value="${p.id}" ${p.id === selPri ? 'selected' : ''}>${esc(p.label)}</option>`).join('');
    const selRep = v('repeat', 'none');
    const repOpts = T().REPEATS.map(r =>
      `<option value="${r.id}" ${r.id === selRep ? 'selected' : ''}>${esc(r.label)}</option>`).join('');

    mount().innerHTML = `
      <div class="scrim" data-action="close-modal"></div>
      <div class="modal-card">
        <div class="modal-head"><h2>${t ? 'Edit task' : 'New task'}</h2>
          ${t ? '' : '<p>Assign it to anyone — it lands on their list.</p>'}</div>
        <div class="modal-body">
          <div class="field-group"><label class="lbl">What needs doing</label>
            <input id="tk-title" value="${esc(v('title', ''))}" placeholder="e.g. Chase the APS from Dr. Reyes' office"></div>
          ${t && t.workflowTemplate === 'annual-review' && t.householdId && RWG.flow ? (() => {
            // Read live, so the list is right on the day and not the day it was booked.
            const w = RWG.flow.waitingFor(t.householdId);
            return `<div class="of-win"><b>${w.length ? 'Waiting for this family' : 'Nothing is waiting for this family'}</b>
              ${w.length ? w.map(c => `<div class="cell-sub">${esc(c.title || c.clientName || '')} · ${esc(RWG.scorecard.productName(c.product))}${c.saidNoReason ? ' · said no: ' + esc(String(c.saidNoReason).split(' — ')[0]) : ''}</div>`).join('')
                : '<div class="cell-sub">Use it for referrals and family members, like their kids.</div>'}</div>`; })() : ''}
          <div class="field-row">
            <div class="field-group"><label class="lbl">Assigned to</label>
              <select id="tk-assignee">${assigneeOpts}</select></div>
            <div class="field-group"><label class="lbl">Due <span style="color:var(--bad)">*</span></label>
              <input id="tk-due" type="date" value="${esc(v('dueDate', ''))}">
              ${U().dateQuick('tk-due', v('dueDate', ''))}</div>
          </div>
          <div class="field-row">
            <div class="field-group"><label class="lbl">Category</label>
              <div class="flex" style="gap:6px">
                <select id="tk-cat" style="flex:1;min-width:0">${catOpts}</select>
                <button class="btn btn-quiet btn-sm" style="flex:none;padding:6px 11px" data-action="tk-cat-new"
                  title="Add a category — it joins the firm's list for everyone">＋</button>
              </div>
              <div id="tk-cat-add" class="flex" style="gap:6px;margin-top:6px;display:none">
                <input id="tk-cat-name" maxlength="${T().CATEGORY_MAX}" style="flex:1;min-width:0"
                  placeholder="e.g. Beneficiary review">
                <button class="btn btn-gold btn-sm" style="flex:none" data-action="tk-cat-save">Add</button>
                <button class="btn btn-ghost btn-sm" style="flex:none" data-action="tk-cat-cancel">Cancel</button>
              </div>
              <div id="tk-cat-hint" class="hint" style="display:none">The whole team gets this one.
                Renaming and removing stay with a partner, in Settings.</div></div>
            <div class="field-group"><label class="lbl">Priority</label>
              <select id="tk-pri">${priOpts}</select></div>
          </div>
          <div class="field-group"><label class="lbl">Repeats</label>
            <select id="tk-rep">${repOpts}</select>
            <div class="hint">A repeating task opens its next copy when you tick this one off.</div></div>
          <div class="field-group"><label class="lbl">Related to</label>
            ${U().pickerHtml({ id: 'tk-rel', type: relType, recordId: relId,
              placeholder: 'Search a contact, opportunity or household…' })}
            <input type="hidden" id="tk-relcontact" value="${esc(v('contactId', '') || '')}">
            <div style="margin-top:8px"><button class="btn btn-quiet btn-sm" data-action="tk-view-ctc"
              title="Look up their phone and email beside this window — you keep everything you have typed">View contact</button></div>
            <div class="hint">Who or what this is for. Not in the book yet? Type the name and
              make it from the same box. It stays attached after the task is done, so it shows
              in that record's history.</div></div>
          <div class="field-group"><label class="lbl">Note <span class="pill-soft" style="font-size:10.5px">optional</span></label>
            ${U().noteEditor({ id: 'tk-note', value: v('note', ''), minHeight: '84px',
              placeholder: 'Anything worth remembering about this task…' })}</div>
        </div>
        <div class="modal-foot">
          ${t && canDelete() ? `<button class="btn btn-quiet" style="color:var(--bad)" data-action="tk-del" data-id="${esc(t.id)}"
            title="Moves to the Trash — a partner can restore it">Delete</button>` : ''}
          <span class="topbar-spacer"></span>
          <button class="btn btn-ghost" data-action="close-modal">Cancel</button>
          ${t ? (t.status === 'done'
            ? `<button class="btn btn-quiet" data-action="tk-save-done" data-id="${esc(t.id)}"
                 title="Keeps your changes and puts it back on the list">↺ Reopen</button>`
            : `<button class="btn btn-navy" data-action="tk-save-done" data-id="${esc(t.id)}"
                 title="Saves what you have typed and ticks it off — no need to close and find it again">✓ Complete</button>`) : ''}
          <button class="btn btn-gold" data-action="tk-save" ${t ? `data-id="${esc(t.id)}"` : ''}>${t ? 'Save' : 'Add task'}</button>
        </div>
      </div>`;
    // Creating an opportunity from this box makes it for whoever the task is
    // already about — that is what the hidden contact is holding.
    U().pickerInit({
      id: 'tk-rel', types: REL_TYPES, create: REL_TYPES, type: relType, recordId: relId,
      context: () => ({ contactId: g('tk-relcontact') || null, householdId: v('householdId', '') || null }),
      onPick: (rec) => {
        const h = document.getElementById('tk-relcontact');
        if (h) h.value = (rec && rec.contactId) || '';
      }
    });
    const inp = document.getElementById('tk-title'); if (inp && !t) inp.focus();
  }

  // ── what a task is, for the type filter ───────────────────
  function kindOf(t) {
    if (t.kind === 'service') return 'service';
    if (t.workflowId) return 'workflow';
    return 'task';
  }

  // ── task rows ─────────────────────────────────────────────
  // Two questions, two chips: WHO is this for, and WHAT is it about.
  // An underwriting step used to answer neither from the task list — you had
  // the step title and nothing else, which is no use at 8am with eleven of them.
  const chipBtn = (act, id, label, icon) =>
    `<button class="chip" style="cursor:pointer;background:rgba(14,36,64,.05);color:var(--navy);border:1px solid var(--line);font-weight:600"
      data-action="${act}" data-id="${esc(id)}" title="${esc(label)}">${icon ? icon + ' ' : ''}${esc(label)}</button>`;

  // The person first — that is the name you recognise at 8am — then the
  // thing itself. A workflow step on the Vargas whole life reads
  // "Maria Vargas · Vargas — whole life", and both chips are live.
  function relatedChip(t) {
    const out = [];
    const started = RWG.hh && RWG.hh.isStarted();
    const c = t.contactId && started ? RWG.hh.contact(t.contactId) : null;
    if (c && !(t.relatedType === 'contact' && t.relatedId === c.id)) {
      out.push(chipBtn('ct-open', c.id, RWG.hh.contactName(c), U().icon('person', 'ic-inline')));
    }
    if (t.relatedId) {
      const act = U().relAction(t.relatedType);
      if (act) out.push(chipBtn(act, t.relatedId, t.relatedLabel || t.relatedType,
        U().relIcon(t.relatedType, 'ic-inline')));
    }
    // The family only when nothing more specific is on the task — a task
    // filed against the household itself, or old data from before contacts
    // carried their own pointer.
    if (!out.length && t.householdId && started) {
      const hh = RWG.hh.household(t.householdId);
      if (hh) out.push(chipBtn('hh-goto', hh.id, hh.name, U().icon('household', 'ic-inline')));
    }
    return out.join('');
  }
  function dueLabel(t, today) {
    if (t.status === 'done') return `<span class="cell-sub">${t.doneAt ? U().fmtRelative(t.doneAt) : 'done'}</span>`;
    if (!t.dueDate) return '<span class="cell-sub">no date</span>';
    if (t.dueDate < today) {
      const days = Math.round((Date.parse(today) - Date.parse(t.dueDate)) / dayMs);
      return `<span style="color:var(--bad);font-weight:700;font-size:12px">${days} day${days === 1 ? '' : 's'} late</span>`;
    }
    if (t.dueDate === today) return '<span style="color:var(--warn);font-weight:700;font-size:12px">Today</span>';
    return `<span class="cell-sub">${U().fmtDate(Date.parse(t.dueDate + 'T12:00:00'))}</span>`;
  }
  // High priority earns a mark; the rest stay quiet so the mark keeps meaning.
  function priorityFlag(t) {
    if (t.priority === 'high') return '<span class="chip tier-low" style="font-size:10.5px;background:rgba(178,58,72,.10);color:var(--bad);border-color:rgba(178,58,72,.32)">high</span>';
    if (t.priority === 'low') return '<span class="cell-sub" style="font-size:11px">low</span>';
    return '';
  }
  function taskRow(t, today, showAssignee) {
    const picking = !!st.sel;
    // The step this one is chained behind, when that step is still open.
    // Normally these rows are not on the list at all; they appear when the
    // chain toggle is on, and then they read as pending, not as work.
    const wait = t.status !== 'done' && RWG.wf && RWG.wf.waitingOn ? RWG.wf.waitingOn(t) : null;
    /* The whole row is the door: it carries the action, and the dispatcher's
       innermost-wins rule keeps every control inside it (the done box, a
       contact chip, a category) doing its own job. In select mode the row
       picks instead of opens, so a batch is click-click-click anywhere. */
    return `<div class="list-row list-row-click${wait ? ' held' : ''}" data-action="${picking ? 'tk-sel' : 'tk-edit'}" data-id="${esc(t.id)}"
        ${picking && st.sel[t.id] ? 'style="background:rgba(194,161,77,.07)"' : ''}>
      ${picking
        ? `<input type="checkbox" data-action="tk-sel" data-id="${esc(t.id)}" ${st.sel[t.id] ? 'checked' : ''}
            style="margin-top:3px;accent-color:var(--gold)" title="Select for deletion">`
        : `<input type="checkbox" data-action="tk-done" data-id="${esc(t.id)}" ${t.status === 'done' ? 'checked' : ''}
            style="margin-top:3px">`}
      <div class="grow">
        <div style="font-size:13.5px;color:var(--ink);${t.status === 'done' ? 'text-decoration:line-through;opacity:.55' : ''}">
          <span data-action="tk-edit" data-id="${esc(t.id)}" style="cursor:pointer">${esc(t.title)}</span></div>
        <div class="flex" style="gap:6px;margin-top:4px;flex-wrap:wrap;align-items:center">
          ${relatedChip(t)}
          ${t.category ? `<button class="tag-chip" data-action="tk-cat-pick" data-cat="${esc(t.category)}">${esc(t.category)}</button>` : ''}
          ${t.workflowName ? `<span class="chip tier-gold" style="font-size:10.5px" title="Step ${(t.workflowStep || 0) + 1} of the ${esc(t.workflowName)} workflow">${U().icon('workflow','ic-inline')} ${esc(t.workflowName)}</span>` : ''}
          ${t.kind === 'service' ? `<span class="chip" style="font-size:10.5px;background:rgba(62,92,130,.10);color:#3E5C82;border:1px solid rgba(62,92,130,.35)">${U().icon('service','ic-inline')} ${esc(t.serviceType || 'Service')}</span>` : ''}
          ${t.kind === 'service' && t.waiting && t.status !== 'done' ? '<span class="chip tier-medium" style="font-size:10.5px">⏸ waiting</span>' : ''}
          ${t.required ? '<span class="chip tier-medium" style="font-size:10.5px" title="A required step — it cannot be marked Funded until this is done">required</span>' : ''}
          ${wait ? `<span class="chip" style="font-size:10.5px;background:rgba(92,107,126,.10);color:var(--muted);border:1px solid rgba(92,107,126,.3)"
            title="Chained: this step opens when “${esc(wait.title)}” is checked off">⛓ after: ${esc(wait.title.length > 34 ? wait.title.slice(0, 33) + '…' : wait.title)}</span>` : ''}
          ${t.repeat && t.repeat !== 'none' ? '<span class="cell-sub" style="font-size:11px" title="Repeats">↻</span>' : ''}
          ${priorityFlag(t)}
          ${showAssignee ? `<span class="pill-soft" style="font-size:11px">${esc((t.assigneeName || '').split(' ')[0])}</span>` : ''}
          ${t.note ? `<span class="cell-sub" style="font-size:11.5px">${U().noteHtml(t.note)}</span>` : ''}
        </div>
      </div>
      <div class="end" style="padding-top:3px">${dueLabel(t, today)}</div>
    </div>`;
  }
  /* Each day group is a lid you can shut. Fifteen rows under one heading
     is a list; fifteen rows under six headings is a day you can read. The
     header is a real button, so it folds from the keyboard too, and the
     count stays visible while it is shut — folding must never become a way
     to lose track of eight overdue tasks. */
  function group(key, label, list, today, showAssignee, tone) {
    if (!list.length) return '';
    const shut = !!folded[key];
    return `<button type="button" class="list-group fold${tone ? ' ' + tone : ''}${shut ? ' shut' : ''}"
        data-action="tk-fold" data-key="${key}" aria-expanded="${shut ? 'false' : 'true'}">
        <span class="fold-caret">▾</span><span>${label}</span><span class="fold-n">${list.length}</span></button>
      ${shut ? '' : list.map(t => taskRow(t, today, showAssignee)).join('')}`;
  }

  // ── the filtered set ──────────────────────────────────────
  // Everything except the WHEN slice, which the body applies as grouping.
  function base(uid) {
    let list = st.when === 'completed' || st.when === 'all' ? T().all() : T().open();
    if (st.when === 'completed') list = list.filter(t => t.status === 'done');
    if (st.who === 'me') list = list.filter(t => t.assigneeUid === uid);
    else if (st.who !== 'all') list = list.filter(t => t.assigneeUid === st.who);
    if (st.kind !== 'all') list = list.filter(t => kindOf(t) === st.kind);
    if (st.cat) list = list.filter(t => (t.category || '') === st.cat);
    return list;
  }

  // ── the right rail ────────────────────────────────────────
  function railHtml(user, isAdmin) {
    const cards = [];

    // 1 · lead follow-ups: callbacks due + appointments today
    if (RWG.data) {
      const endOfToday = new Date(); endOfToday.setHours(23, 59, 59, 999);
      const startOfToday = new Date(); startOfToday.setHours(0, 0, 0, 0);
      /* YOUR leads — the card says so, and it has to mean it. A partner
         sees the whole leads table, so `isAdmin ||` here quietly turned a
         personal to-do list into the firm's backlog: five overdue
         callbacks belonging to agents, on the screen of somebody who works
         no leads at all. The morning list only carries work that is
         actually yours; the firm's view of the same thing is the Leads
         screen, where it can be reassigned. */
      const mine = (l) => !!l.assignedTo && l.assignedTo === user.id;
      const calls = D().leadsRaw().filter(l => mine(l) && l.callbackAt && l.callbackAt <= endOfToday.getTime());
      const appts = D().leadsRaw().filter(l => mine(l) && l.apptDate && l.apptDate >= startOfToday.getTime() && l.apptDate <= endOfToday.getTime());
      if (calls.length || appts.length) {
        const rows = appts.map(l => `<div class="list-row" style="gap:9px">
            <span style="flex:none">📅</span>
            <span style="min-width:0"><span style="font-size:13px;color:var(--ink);cursor:pointer;font-weight:600" data-action="open-lead" data-id="${esc(l.id)}">${esc(D().fullName(l))}</span>
            <span class="cell-sub" style="display:block">Appointment ${new Date(l.apptDate).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</span></span></div>`)
          .concat(calls.map(l => `<div class="list-row" style="gap:9px">
            <span style="flex:none">${U().icon('phone','ic-sm')}</span>
            <span style="min-width:0"><span style="font-size:13px;color:var(--ink);cursor:pointer;font-weight:600" data-action="open-lead" data-id="${esc(l.id)}">${esc(D().fullName(l))}</span>
            <span class="cell-sub" style="display:block">Callback ${l.callbackAt < startOfToday.getTime() ? 'overdue' : 'today'}</span></span></div>`))
          .join('');
        cards.push(`<div class="card flush">
          <div class="list-head"><span class="t">Today from your leads</span></div>${rows}</div>`);
      }
    }

    // 2 · key dates ahead (birthdays, 14 days, whole book)
    if (H().isStarted()) {
      const bdays = H().upcomingBirthdays(14).slice(0, 6);
      if (bdays.length) {
        cards.push(`<div class="card flush">
          <div class="list-head"><span class="t">Key dates ahead</span> <span class="cell-sub">14 days</span></div>
          ${bdays.map(b => {
            return `<div class="list-row" style="gap:9px">
              <span style="flex:none">🎂</span>
              <span style="min-width:0;flex:1"><span style="font-size:13px;color:var(--ink);font-weight:600;cursor:pointer" data-action="ct-open" data-id="${esc(b.contact.id)}">${esc(H().contactName(b.contact))}</span>
              <span class="cell-sub" style="display:block">turns ${b.turning}</span></span>
              <span class="cell-sub" style="flex:none">${b.inDays === 0 ? 'today' : 'in ' + b.inDays + 'd'}</span></div>`;
          }).join('')}</div>`);
      }
    }

    // 3 · going quiet: open cases nobody has touched in 14 days
    if (SD().isStarted()) {
      const stale = SD().cases()
        .filter(c => (c.state === 'Opened' || c.state === 'Submitted') && !c.pendingClose
          && (isAdmin || c.agentUid === user.id))
        .map(c => ({ c, days: Math.floor((Date.now() - Date.parse(c.updatedAt || c.createdAt || 0)) / dayMs) }))
        .filter(x => x.days >= 14)
        .sort((a, b) => b.days - a.days).slice(0, 6);
      if (stale.length) {
        cards.push(`<div class="card flush">
          <div class="list-head"><span class="t">Going quiet</span> <span class="cell-sub">no touch in 14+ days</span></div>
          ${stale.map(x => `<div class="list-row" style="gap:9px">
            <span style="flex:none;width:7px;height:7px;background:var(--bad);border-radius:50%;margin-top:6px"></span>
            <span style="min-width:0;flex:1"><span style="font-size:13px;color:var(--ink);font-weight:600;cursor:pointer" data-action="cs-open" data-id="${esc(x.c.recordId)}">${esc(x.c.clientName || '(no name)')}</span>
            <span class="cell-sub" style="display:block">${esc(SC().productName(x.c.product))} · ${esc(RWG.pipelines.stageLabel(x.c.product, RWG.pipelines.stageForCase(x.c)))}</span></span>
            <span style="flex:none;font-size:11.5px;color:var(--bad);font-weight:700">${x.days}d</span></div>`).join('')}</div>`);
      }
    }

    return cards.join('');
  }

  // ── the screen ────────────────────────────────────────────
  function screenHtml(user, ctx) {
    const today = T().todayKey();
    const uid = user.id;
    const shown = base(uid);
    /* A workflow step chained behind another one is not work anybody can
       start — it is work that has not begun. Launching a life case put all
       seven steps on the list at once, four of them impossible, and a list
       where most rows cannot be actioned is a list people stop reading.
       They wait their turn off-screen and arrive when the step before them
       is ticked, with a real due date instead of the launch estimate.
       Asked of the WHOLE book, never of the filtered list: the step you
       are waiting on is usually somebody else's. */
    const held = (RWG.wf && RWG.wf.blockedIds) ? RWG.wf.blockedIds() : {};
    const heldN = shown.filter(t => held[t.id]).length;
    const list = st.chain ? shown : shown.filter(t => !held[t.id]);
    const gps = T().groupByDue(list.filter(t => t.status !== 'done'), today);
    const showAssignee = st.who !== 'me';
    const rail = railHtml(user, ctx.isAdmin);

    // Overdue, today, tomorrow, the rest of this week, next week, then
    // everything after that. The tone carries the deadline: red is late,
    // amber is today, and it cools off as the date moves away.
    const days = (far) => group('overdue', 'Overdue', gps.overdue, today, showAssignee, 'bad')
      + group('today', 'Today', gps.today, today, showAssignee, 'warn')
      + group('tomorrow', 'Tomorrow', gps.tomorrow, today, showAssignee, 'gold')
      + group('week', 'This week', gps.week, today, showAssignee, 'cool')
      + (far ? group('next', 'Next week', gps.next, today, showAssignee, 'cool')
        + group('later', 'Future', gps.later, today, showAssignee)
        + group('nodate', 'No date', gps.nodate, today, showAssignee) : '');

    let body = '';
    if (st.when === 'completed') {
      const done = list.slice().sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));
      body = group('done', 'Completed', done, today, showAssignee);
    } else if (st.when === 'overdue') {
      body = group('overdue', 'Overdue', gps.overdue, today, showAssignee, 'bad');
    } else if (st.when === 'today') {
      body = group('today', 'Today', gps.today, today, showAssignee, 'warn');
    } else if (st.when === 'week') {
      body = days(false);
    } else {
      // upcoming (default) and everything
      body = days(true);
      if (st.when === 'all') {
        const done = list.filter(t => t.status === 'done').sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));
        body += group('done', 'Completed', done, today, showAssignee);
      }
    }

    const narrowed = st.kind !== 'all' || st.cat || st.who !== 'me' || st.when !== 'upcoming';
    const empty = narrowed
      ? `<div class="empty" style="padding:44px 16px"><div class="ec">🔍</div>
           <h3>Nothing matches those filters</h3>
           <p>Widen the range, or <button class="btn btn-quiet btn-sm" data-action="tk-reset">reset the filters</button></p></div>`
      : `<div class="empty" style="padding:44px 16px"><div class="ec">☀️</div>
           <h3>Clear</h3><p>Nothing open. Add a task, or enjoy it while it lasts.</p></div>`;

    const doneWk = T().doneThisWeek().filter(t => st.who === 'all' || t.assigneeUid === (st.who === 'me' ? uid : st.who));

    /* Four dropdowns, one line, no sideways scroll. The bar used to read
       as a sentence — "Filtering by [x] assigned to [y] in category [z]" —
       pinned to a single line with overflow-x:auto, so it scrolled once it
       ran out of room. The connector words were what made it long, and
       every option already names itself ("Upcoming", "All work",
       "Assigned to me", "All categories"), so the words go and the
       controls stay. It wraps now rather than scrolling, and everything
       is short enough that it rarely needs to. */
    const sel = (id, opts) => `<select id="${id}">${opts}</select>`;
    const whenOpts = WHEN.map(w => `<option value="${w.id}" ${st.when === w.id ? 'selected' : ''}>${esc(w.label)}</option>`).join('');
    const kindOpts = KINDS.map(k => `<option value="${k.id}" ${st.kind === k.id ? 'selected' : ''}>${esc(k.label)}</option>`).join('');
    const users = D().users().filter(u => u.status === 'active');
    const whoOpts = [`<option value="me" ${st.who === 'me' ? 'selected' : ''}>Assigned to me</option>`,
      `<option value="all" ${st.who === 'all' ? 'selected' : ''}>Anyone</option>`]
      .concat(users.filter(u => u.id !== uid).map(u =>
        `<option value="${esc(u.id)}" ${st.who === u.id ? 'selected' : ''}>${esc(u.name)}</option>`)).join('');
    const catOpts = [`<option value="" ${!st.cat ? 'selected' : ''}>All categories</option>`]
      .concat(T().categories().map(c =>
        `<option value="${esc(c)}" ${st.cat === c ? 'selected' : ''}>${esc(c)}</option>`)).join('');

    const count = st.when === 'completed' ? list.length
      : Object.keys(gps).reduce((n, k) => n + gps[k].length, 0);
    const picked = st.sel ? Object.keys(st.sel).length : 0;

    return `<div class="mw-stack">
      ${rail ? `<div class="mw-top">${rail}</div>` : ''}
      <div class="card flush">
        <div class="list-head tk-head">
          <span class="t">Tasks</span>
          <span class="s">${gps.overdue.length ? gps.overdue.length + ' overdue · ' : ''}${count} shown</span>
          <span class="topbar-spacer"></span>
          ${st.sel ? `
            <span class="cell-sub" style="font-weight:700">${picked} selected</span>
            <button class="btn btn-quiet btn-sm" data-action="tk-sel-all">All shown</button>
            ${canDelete() ? `<button class="btn btn-sm" style="background:rgba(178,58,72,.09);color:var(--bad);border:1px solid rgba(178,58,72,.35)"
              data-action="tk-del-sel" ${picked ? '' : 'disabled'}>Move to Trash</button>` : ''}
            <button class="btn btn-quiet btn-sm" data-action="tk-sel-off">Cancel</button>`
          : `<button class="btn btn-quiet btn-sm" data-action="ds-open" data-who="${esc(st.who)}"
              title="Print one page of someone's day for their desk: appointments, cases waiting to fund, to-dos">Day sheet</button>
            <button class="btn btn-quiet btn-sm" data-action="tk-sel-on" title="Pick several tasks to move to another day${canDelete() ? ', or to the Trash' : ''}">Select</button>
            <button class="btn btn-gold btn-sm" data-action="tk-new">＋ Add task</button>`}
        </div>
        ${st.sel ? `<div class="list-toolbar tk-move">
          <span class="tb-word">Move to</span>
          <input id="tk-move-date" type="date" min="${today}" value="${esc(st.moveTo || '')}">
          ${U().dateQuick('tk-move-date', st.moveTo || '')}
          <button class="btn btn-navy btn-sm" data-action="tk-move-sel" ${picked ? '' : 'disabled'}>Move ${picked || ''} ${picked === 1 ? 'task' : 'tasks'}</button>
        </div>` : ''}
        <div class="list-toolbar tb-wrap">
          ${sel('tk-f-when', whenOpts)}
          ${sel('tk-f-kind', kindOpts)}
          ${sel('tk-f-who', whoOpts)}
          ${sel('tk-f-cat', catOpts)}
          <span class="topbar-spacer"></span>
          ${heldN ? `<button class="btn btn-quiet btn-sm" data-action="tk-chain"
            title="Workflow steps chained behind an earlier step — they join the list when the step before them is checked off">⛓ ${st.chain ? 'Hide' : 'Show'} ${heldN} waiting</button>` : ''}
          ${narrowed ? '<button class="btn btn-quiet btn-sm" data-action="tk-reset">Reset</button>' : ''}
        </div>
        ${body || empty}
        ${doneWk.length && st.when !== 'completed' ? `<div class="list-foot"><span class="cell-sub">✓ ${doneWk.length} done in the last 7 days</span></div>` : ''}
      </div>
    </div>`;
  }

  /* Reading the window, shared by Save and by Complete.

     Complete has to write what was typed BEFORE it changes the status. The
     note somebody just finished writing is the single most losable thing in
     this box, and it is the whole reason the button exists: you write down
     what happened on the call, and then you want to tick the thing off.
     Making them two journeys is how notes go missing.

     Returns null when the window is not answerable, having already said so. */
  function readTaskFields(el) {
    const title = g('tk-title').trim();
    if (!title) { U().toast('What needs doing?'); return null; }
    /* Blank to open, required to save. Carlos, 30 Aug '26.

       These are two halves of one rule and neither works alone. Pre-filling
       today made the date a record of when somebody typed rather than a
       decision about when the work is wanted, which is how "overdue" came
       to mean nothing. Leaving it merely optional fixed the guess and
       opened a way to say nothing at all, and a task nobody has scheduled
       is a task nobody has to be late on.

       So the box opens empty — no answer is put in anyone's mouth — and it
       will not save until somebody has given one. The question is asked
       once, here, because this is the gate both Save and Complete pass
       through; putting it on the button would let the other door past. */
    const due = g('tk-due');
    if (!due) { U().toast('When is this due? A task nobody has dated is one nobody can be late on'); return null; }
    if (!U().pickerSettle('tk-rel')) return null;   // a typed-but-unchosen name is not an answer
    const uid = g('tk-assignee');
    const u = D().user(uid) || RWG.auth.currentUser();
    // The select says what this is about; everything else is derived.
    // A lead pointer has no entry in the list (leads are worked in their
    // own screen), so an untouched select must not silently detach one.
    const t0 = el.dataset.id ? T().task(el.dataset.id) : null;
    const picked = U().pickerValue('tk-rel');
    const keepLead = t0 && t0.relatedType === 'lead' && !picked.type;
    const r = keepLead
      ? { type: 'lead', id: t0.relatedId, label: t0.relatedLabel || '',
          contactId: t0.contactId || null, householdId: t0.householdId || null }
      : U().pickResolve(picked.type, picked.id);
    return {
      title: title, note: U().noteRead('tk-note'),
      assigneeUid: uid || u.id, assigneeName: u.name || '',
      dueDate: due,
      category: g('tk-cat'), priority: g('tk-pri') || 'none', repeat: g('tk-rep') || 'none',
      relatedType: r.type, relatedId: r.id, relatedLabel: r.label,
      // Who it is for. An opportunity not yet linked to a person keeps
      // whoever the task already knew — the person you opened it from —
      // rather than losing them. Re-pointing at a household clears it,
      // because a household task is nobody's in particular.
      contactId: r.contactId
        || (r.type === 'case' ? (g('tk-relcontact') || (t0 && t0.contactId) || null) : null),
      householdId: r.householdId || null
    };
  }

  RWG.modules.register({
    id: 'mywork',
    title: 'Tasks',
    enabled: true,
    roles: ['admin', 'agent'],
    nav: [{
      view: 'mywork', label: 'Tasks', icon: 'today',
      badge: () => {
        // Lazy-starts the listener so the badge is live from first paint —
        // idempotent, and the callback is the usual repaint.
        const u = RWG.auth.currentUser();
        if (u && u.status === 'active' && RWG.tasks && !RWG.tasks.isStarted()) {
          RWG.tasks.init(u, RWG.app.renderMain);
          return 0;
        }
        const eff = RWG.app.effectiveUser ? RWG.app.effectiveUser() : u;
        return RWG.tasks && RWG.tasks.isStarted() && eff ? RWG.tasks.dueCount(eff.id) : 0;
      }
    }],
    meta: { mywork: { t: 'Tasks', s: 'Everything you owe, in one list' } },
    state: st,

    home: {
      tile: () => ({
        icon: 'today', title: 'Tasks',
        desc: 'Your tasks, callbacks, key dates and stale cases — the morning screen.',
        view: 'mywork'
      })
    },

    onEnter() {
      const me = RWG.auth.currentUser();
      if (!T().isStarted()) T().init(me, RWG.app.renderMain);
      if (!H().isStarted()) H().init(me, RWG.app.renderMain);
      if (!SD().isStarted()) SD().init(me, RWG.app.renderMain);
      RWG.pipelines.init();
    },

    onChange(e) {
      const map = { 'tk-f-when': 'when', 'tk-f-kind': 'kind', 'tk-f-who': 'who', 'tk-f-cat': 'cat' };
      // Remembered, not repainted: picking rows repaints the screen, and the
      // day chosen first has to survive that. A repaint here would also
      // throw the caret out of the date box halfway through typing a year.
      if (e.target.id === 'tk-move-date') { st.moveTo = e.target.value; return; }
      const key = map[e.target.id];
      if (!key) return;
      st[key] = e.target.value;
      RWG.app.renderMain();
    },

    actions: {
      'tk-who': (el) => { st.who = el.dataset.who; RWG.app.renderMain(); },
      'tk-cat-pick': (el) => { st.cat = el.dataset.cat || ''; RWG.app.renderMain(); },
      'tk-reset': () => { st.who = 'me'; st.when = 'upcoming'; st.kind = 'all'; st.cat = ''; st.chain = false; RWG.app.renderMain(); },
      'tk-chain': () => { st.chain = !st.chain; RWG.app.renderMain(); },
      'tk-fold': (el) => {
        const k = el.dataset.key;
        if (folded[k]) delete folded[k]; else folded[k] = 1;
        saveFold();
        RWG.app.renderMain();
      },
      // A task started from a record is already about that record. The most
      // specific pointer wins: the opportunity you were looking at, then the
      // person, then the family — never the family when a person was named.
      'tk-new': (el) => {
        const d = (el && el.dataset) || {};
        const r = d.case ? U().pickResolve('case', d.case)
          : d.contact ? U().pickResolve('contact', d.contact)
          : d.hh ? U().pickResolve('household', d.hh) : null;
        const preset = {};
        if (r && r.type) {
          preset.relatedType = r.type; preset.relatedId = r.id; preset.relatedLabel = r.label;
          // An opportunity started from a person keeps that person, even when
          // the case itself has not been linked to one yet.
          preset.contactId = r.contactId || d.contact || null;
          preset.householdId = r.householdId || null;
        }
        taskModal(null, preset);
      },
      'tk-edit': (el) => { const t = T().task(el.dataset.id); if (t) taskModal(t); },
      /* ── a category you can make where you noticed it was missing ──
         Carlos, Aug '26: everyone can ADD. The ＋ is beside the select
         rather than on the Settings screen because the moment a category
         turns out to be missing is the moment somebody is filing a task,
         and Settings is a partner-only door — they were choosing "none"
         instead. Only adding: the list itself is still the firm's. */
      'tk-cat-new': () => {
        const row = document.getElementById('tk-cat-add');
        const hint = document.getElementById('tk-cat-hint');
        if (row) row.style.display = 'flex';
        if (hint) hint.style.display = '';
        const box = document.getElementById('tk-cat-name');
        if (box) box.focus();
      },
      'tk-cat-cancel': () => {
        const row = document.getElementById('tk-cat-add');
        const hint = document.getElementById('tk-cat-hint');
        const box = document.getElementById('tk-cat-name');
        if (box) box.value = '';
        if (row) row.style.display = 'none';
        if (hint) hint.style.display = 'none';
      },
      'tk-cat-save': (el) => {
        const box = document.getElementById('tk-cat-name');
        const typed = box ? box.value : '';
        if (!String(typed).trim()) { U().toast('Name the category first'); if (box) box.focus(); return; }
        if (el) el.disabled = true;
        T().addCategory(typed).then(r => {
          /* Repaint the select in place, not the window. A full render
             would throw away the title, the note and the record they have
             already picked, which is a steep price for adding a word. */
          const sel = document.getElementById('tk-cat');
          if (sel) { sel.innerHTML = catOptions(r.name, catKeep); sel.value = r.name; }
          const row = document.getElementById('tk-cat-add');
          const hint = document.getElementById('tk-cat-hint');
          if (box) box.value = '';
          if (row) row.style.display = 'none';
          if (hint) hint.style.display = 'none';
          if (el) el.disabled = false;
          U().toast(r.added
            ? '“' + r.name + '” added — the whole team has it now'
            : '“' + r.name + '” was already on the list', true);
        }).catch(e => {
          /* Offline, refused by the rules, or somebody else added a word
             in the same second — all three deserve one more click, so what
             they typed stays exactly where they typed it.

             Carlos, 21 Aug '26: his agents reported they could not add a
             category, and the toast said "Missing or insufficient
             permissions" — true, and useless. Nothing in this app gates
             the ＋ by role; a refusal here can only mean the rule that
             opens config/taskcategories to the team has not been published
             in the Firebase console yet. An agent cannot fix that and
             should not be left guessing, so the message names the person
             who can. */
          if (el) el.disabled = false;
          const msg = String((e && e.message) || '');
          U().toast(/permission|insufficient|PERMISSION_DENIED/i.test(msg)
            ? 'Not allowed yet — adding categories needs Carlos to publish the updated rules. Ask him, then try again.'
            : 'Could not add it — ' + (msg || 'try again'));
          if (box) box.focus();
        });
      },
      // ── selection & deletion (partners; everything goes via the Trash) ──
      'tk-sel-on': () => { st.sel = {}; st.moveTo = ''; RWG.app.renderMain(); },
      'tk-sel-off': () => { st.sel = null; st.moveTo = ''; RWG.app.renderMain(); },
      'tk-sel': (el) => {
        if (!st.sel) return;
        if (st.sel[el.dataset.id]) delete st.sel[el.dataset.id];
        else st.sel[el.dataset.id] = 1;
        RWG.app.renderMain();
      },
      /* "All shown" means the rows on the screen, read off the screen.
         It used to take base(), which is the list BEFORE the When slice
         and the chain filter: on Overdue it picked every open task in the
         book, future ones included, plus the chained steps nobody can see.
         Harmless while the only thing to do with a selection was a partner
         reading a count in a confirm box; not once the same button feeds
         Move, where nobody is asked twice. A folded group shows no rows,
         so it contributes none — what you can see is what you get. */
      'tk-sel-all': () => {
        if (!st.sel) return;
        document.querySelectorAll('.list-row[data-action="tk-sel"][data-id]')
          .forEach(r => { st.sel[r.dataset.id] = 1; });
        RWG.app.renderMain();
      },
      /* Several tasks, one new day. Carlos, 29 Oct '26: "the ability in the
         Task section to move multiple tasks at once into a future day of my
         picking."

         Open to everyone, unlike the Trash beside it. Anybody can already
         re-date a task one at a time from its window, so doing it to five
         at once is the same power with fewer clicks, not a new one.

         Today or later only: a day already gone would turn every task in
         the batch overdue the moment it landed, and nobody picks that on
         purpose. Completed tasks ride along in a selection but are left
         where they are — moving the due date of finished work only makes
         its history wrong. */
      'tk-move-sel': () => {
        if (!st.sel) return;
        const day = g('tk-move-date') || st.moveTo || '';
        if (!day) { U().toast('Pick the day to move them to'); return; }
        if (day < T().todayKey()) { U().toast('That day has passed — pick today or later'); return; }
        const sel = Object.keys(st.sel).map(id => T().task(id)).filter(Boolean);
        const ids = sel.filter(t => t.status !== 'done').map(t => t.id);
        const skipped = sel.length - ids.length;
        if (!ids.length) { U().toast('Nothing to move — completed tasks keep their dates'); return; }
        const when = U().fmtDate(Date.parse(day + 'T12:00:00'));
        st.sel = null; st.moveTo = '';
        T().redate(ids, day)
          .then(() => U().toast('Moved ' + ids.length + (ids.length === 1 ? ' task' : ' tasks') + ' to ' + when
            + (skipped ? ' (' + skipped + ' completed left alone)' : ''), true))
          .catch(() => U().toast('Some did not move — check their dates and try again'));
        RWG.app.renderMain();   // the cache already moved; paint now, settle later
      },
      'tk-del-sel': () => {
        if (!st.sel) return;
        const ids = Object.keys(st.sel).filter(id => T().task(id));
        if (!ids.length) return;
        if (!confirm('Move ' + ids.length + (ids.length === 1 ? ' task' : ' tasks')
          + ' to the Trash? A partner can restore them from there.')) return;
        Promise.all(ids.map(id => T().removeTask(id)))
          .then(() => U().toast(ids.length + ' moved to the Trash', true))
          .catch(() => U().toast('Some did not delete — check the Trash for what made it'))
          .then(() => { st.sel = null; RWG.app.renderMain(); });
        st.sel = null;
        RWG.app.renderMain();   // the cache already moved; paint now, settle later
      },
      'tk-del': (el) => {
        const t = T().task(el.dataset.id); if (!t) return;
        if (!confirm('Move “' + (t.title || 'this task') + '” to the Trash?')) return;
        T().removeTask(el.dataset.id);
        closeTop();
        if (RWG.refreshOppSteps) RWG.refreshOppSteps();   // the window underneath follows
        RWG.app.renderMain();
        U().toast('Moved to the Trash — restorable from there', true);
      },
      'tk-save': (el) => {
        const fields = readTaskFields(el);
        if (!fields) return;
        if (el.dataset.id) T().saveTask(Object.assign({ id: el.dataset.id }, fields));
        else T().addTask(fields);
        closeTop();
        if (RWG.refreshOppSteps) RWG.refreshOppSteps();   // the window underneath follows
        RWG.app.renderMain();
        U().toast(el.dataset.id ? 'Saved' : 'Task added — it is on ' + (fields.assigneeName || 'their') + "'s list", true);
      },
      /* Write it down and tick it off, in one press.
         Carlos, 25 Aug '26: "I put the notes and I want to complete it, I
         don't have a Complete option until I leave the window and check the
         box."

         The save always happens first, and it happens even when the tick
         cannot — a chained step whose predecessor is still open refuses to
         complete, and refusing to keep what was typed as well would punish
         somebody for writing a good note. So: save, then either complete
         and close, or stay open and say what is in the way. */
      'tk-save-done': (el) => {
        const id = el.dataset.id;
        const fields = readTaskFields(el);
        if (!fields) return;
        T().saveTask(Object.assign({ id: id }, fields));

        const t = T().task(id);
        const reopening = t && t.status === 'done';
        // No CMI without a signed application. Un-ticking is always free,
        // so the gate is only asked about on the way to done.
        const blocked = !reopening && RWG.wf && RWG.wf.waitingOn ? RWG.wf.waitingOn(t) : null;
        if (blocked) {
          RWG.app.renderMain();
          U().toast('Saved — but not done yet. First: ' + (blocked.title || 'the step before it'));
          return;                                   // window stays open, note is safe
        }

        const willRepeat = !!(t && t.repeat && t.repeat !== 'none' && !reopening && !t.spawnedNext);
        const p = T().toggleDone(id);
        closeTop();
        if (RWG.refreshOppSteps) RWG.refreshOppSteps();
        RWG.app.renderMain();
        if (reopening) { U().toast('Reopened', true); return; }
        U().toast('Done', true);
        if (willRepeat && p && p.then) p.then(next => {
          if (next) U().toast('The next one is set for ' + U().fmtDate(Date.parse(next.dueDate + 'T12:00:00')), true);
        });
      },
      /* The person this task is about, beside the window instead of
         instead of it. Read from the picker at CLICK time, not at render
         time, so it follows whatever is in the box right now — including
         a record chosen a second ago on a task that has never been saved. */
      'tk-view-ctc': () => {
        const v = U().pickerValue ? U().pickerValue('tk-rel') : null;
        if (!v || !v.id) { U().toast('Pick who this is for first'); return; }
        if (RWG.contactPanel) RWG.contactPanel(v.type, v.id);
      },
      'tk-done': (el) => {
        const t = T().task(el.dataset.id);
        // A chained step stays shut until the one it waits for is done —
        // no CMI without a signed application. Un-ticking is always free.
        if (t && t.status !== 'done' && RWG.wf && RWG.wf.waitingOn) {
          const b = RWG.wf.waitingOn(t);
          if (b) { U().toast('First: ' + (b.title || 'the step before it')); RWG.app.renderMain(); return; }
        }
        const willRepeat = !!(t && t.repeat && t.repeat !== 'none' && t.status !== 'done' && !t.spawnedNext);
        const p = T().toggleDone(el.dataset.id);
        RWG.app.renderMain();   // the cache already moved; paint now, confirm later
        if (willRepeat && p && p.then) p.then(next => {
          if (next) U().toast('Done — the next one is set for ' + U().fmtDate(Date.parse(next.dueDate + 'T12:00:00')), true);
        });
      }
    },

    render(view, user, ctx) {
      if (!T().isStarted()) return `<div class="empty" style="padding:60px"><div class="ec">⏳</div><h3>Loading…</h3></div>`;
      return screenHtml(user, ctx);
    }
  });
})();
