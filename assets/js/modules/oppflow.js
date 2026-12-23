/* ============================================================
   RWG Platform — Opportunity flow, the screens (January 2027)

   opp-flow.js holds the rules; this file is what a person sees:
     · the short questions a move asks (a date, a next step)
     · "Not going ahead": a client goes back to Identified, anybody
       else goes in front of the team
     · Team Review, the Hit List, and sorting the old cards
     · the Funding Meeting and the client review it books

   Every write goes through scorecardData / tasks / workflows. Nothing
   here touches Firestore on its own.
   ============================================================ */
window.RWG = window.RWG || {};

(function () {
  const F  = () => RWG.flow;
  const P  = () => RWG.pipelines;
  const SD = () => RWG.scorecardData;
  const SC = () => RWG.scorecard;
  const H  = () => RWG.hh;
  const T  = () => RWG.tasks;
  const U  = () => RWG.ui;
  const esc = (s) => U().esc(s);
  const el = (id) => document.getElementById(id);
  const val = (id) => { const x = el(id); return x ? String(x.value || '').trim() : ''; };
  const nice = (key) => key ? U().fmtDate(Date.parse(key + 'T12:00:00')) : '';
  const nameOf = (c) => c.title || c.clientName || '(no name)';
  const plain = (why) => String(why || '').replace(' — ', ': ');   // stored "Reason — note", the way lost reasons always were
  const fail = (what) => (e) => U().toast(what + ': ' + ((e && e.message) || 'try again'));

  // Layer 2 when a window is already open on layer 1, the way a task does.
  function mount() {
    const m1 = el('modal-mount'), m2 = el('modal-mount-2');
    return (m2 && m1 && m1.firstElementChild) ? m2 : m1;
  }
  function closeAll() { ['modal-mount-2', 'modal-mount'].forEach(i => { const m = el(i); if (m) m.innerHTML = ''; }); }
  function modal(o) {
    (o.at || mount()).innerHTML = `
      <div class="scrim" data-action="close-modal"></div>
      <div class="modal-card ${o.size || 'modal-sm'}" role="dialog" aria-modal="true">
        <div class="modal-head"><h2>${o.title}</h2>${o.sub ? `<p>${o.sub}</p>` : ''}</div>
        <div class="modal-body">${o.body}</div>
        <div class="modal-foot">${o.foot}</div>
      </div>`;
  }
  const cancel = '<button class="btn btn-ghost" data-action="close-modal">Cancel</button>';

  // ── field blocks, shared by every window below ────────────
  const dateField = (id, label, value, hint) => `
    <div class="field-group"><label class="lbl" for="${id}">${label}</label>
      <input id="${id}" type="date" value="${esc(value || '')}">
      ${hint ? `<div class="hint">${hint}</div>` : ''}</div>`;
  // "Other" opens the same notes box a task has: the toolbar, Insert date, all of it.
  const waitNote = (id, c) => U().noteEditor({ id: id, value: c.waitingNote || '', minHeight: '84px',
    placeholder: 'What are we waiting on?' });
  const waitField = (c, cur) => `
    <div class="field-group"><label class="lbl" for="of-wait">What are we waiting on?</label>
      <select id="of-wait"><option value="">Nothing in particular</option>${F().WAITING.map(w =>
        `<option value="${w.id}" ${w.id === cur ? 'selected' : ''}>${esc(w.label)}</option>`).join('')}</select>
      <div id="of-wait-other" class="of-other" ${cur === 'other' ? '' : 'hidden'}><label class="lbl">Notes</label>${waitNote('of-wait-note', c)}</div></div>`;
  document.addEventListener('change', (e) => {
    const t = e.target; if (!t) return;
    if (t.id === 'of-wait') openNotes('of-wait', t.value === 'other');
    if (t.id === 'of-along') {
      const both = document.querySelector('input[name="of-gate"][value="both"]');
      if (both && t.value) both.checked = true;          // choosing a reason is choosing "both"
      openNotes('of-along', t.value === 'Other');
    }
    if (t.name === 'of-gate') openNotes('of-along', t.value === 'both' && val('of-along') === 'Other');
  });
  function openNotes(id, on) {
    const box = el(id + '-other'); if (!box || box.hidden === !on) return;
    box.hidden = !on;
    if (on && el(id + '-note')) el(id + '-note').focus();
  }
  const NO_NOTE = 'Type what you are waiting on, or pick one of the others';
  // What a card is waiting on, in words. "Other" on its own says nothing, so
  // the latest thing written in its notes speaks for it.
  function waitText(c, n) {
    const label = F().waitingLabel(c.waitingOn);
    return c.waitingOn === 'other' ? latest(c.waitingNote, n) || label : label;
  }
  // Why it runs beside the lead, the same way.
  const alongText = (c, n) => (c.alongside === 'Other' && latest(c.alongsideNote, n)) || c.alongside || '';
  function latest(note, n) {
    const M = RWG._casesModule, t = M ? M.detailsPreview(note) : '';
    return t && n ? M.clip(t, n) : t;
  }
  // Leaving Presentation Scheduled ticks the booked presentation off, so it
  // cannot also be the answer to "what happens next".
  const stepAfter = (c) => F().nextStep(c, F().stepIndex('opp-meeting'));
  function stepField(c, title, inDays) {
    const t = stepAfter(c);
    if (t) return `<div class="field-group"><label class="lbl">Next step</label>
      <div class="of-have">${esc(t.title)}<span class="cell-sub">${t.dueDate ? nice(t.dueDate) : 'no date'} · ${esc((t.assigneeName || '').split(' ')[0])}</span></div>
      <div class="hint">Already on the list. Add another only if you need one.</div>
      <div class="of-step"><input id="of-step" aria-label="Another next step" placeholder="Another next step (optional)">
        <input id="of-step-due" type="date" aria-label="Due" value="${F().addDays(F().today(), inDays)}"></div></div>`;
    return `<div class="field-group"><label class="lbl" for="of-step">Next step <span style="color:var(--bad)">*</span></label>
      <div class="of-step"><input id="of-step" value="${esc(title)}">
        <input id="of-step-due" type="date" aria-label="Due" value="${F().addDays(F().today(), inDays)}"></div>
      <div class="hint">Becomes a task for ${esc((c.agentName || 'the advisor').split(' ')[0])}, on this opportunity.</div></div>`;
  }
  const reasonOpts = (first) => (first ? `<option value="">${esc(first)}</option>` : '')
    + P().lostReasons().map(r => `<option>${esc(r)}</option>`).join('');

  // First Submitted stage on this product's board: Application, or Gather
  // Statements & Documents for planning.
  const yesStage = (c) => {
    const s = P().pipelineForProduct(c.product).stages.find(x => x.bucket === 'Submitted');
    return s ? s.id : null;
  };
  const checklists = (c, stageId) => (RWG.wf && RWG.wf.candidates)
    ? RWG.wf.candidates(Object.assign({}, c, { stageId: stageId })).filter(t => t.trigger.bucket === 'Submitted') : [];

  /* What each stage needs to know before a card may sit in it. `sorting`
     adds what only an old card has to answer. */
  function askHtml(c, stageId, sorting) {
    const today = F().today();
    if (stageId === 'uncovered') {
      const hhNext = F().nextReview(F().householdIdOf(c));
      return dateField('of-review', 'Next review date',
        hhNext || (c.reviewAt >= today ? c.reviewAt : '') || F().reviewDate(F().householdIdOf(c)),
        hhNext ? 'This family’s next client review.' : 'When this one comes back up. It waits quietly until then.');
    }
    if (stageId === 'interested') return waitField(c, c.waitingOn || '') + stepField(c, 'Get what we need and book the presentation', 3);
    if (stageId === 'pres-sched') return dateField('of-meeting', 'Presentation date <span style="color:var(--bad)">*</span>',
      c.meetingAt >= today ? c.meetingAt : '', 'Goes on the task list for that day.');
    if (stageId === 'pres-ran') {
      const known = c.firstPresentedAt || (F().stage(c) === 'pres-ran' ? F().keyOf(c.stageAt) : '')
        || (c.meetingAt && c.meetingAt <= today ? c.meetingAt : '');
      // An old card did not happen today. Better a blank than a made-up date.
      const seen = known || (sorting ? '' : today);
      return (c.firstPresentedAt ? '' : dateField('of-seen', 'When did they see their numbers?', seen,
          sorting ? 'Leave it blank if nobody remembers. The 30 days start today either way.' : 'Kept for good, even if the card moves back.'))
        + waitField(c, c.waitingOn || 'client') + stepField(c, 'Follow up on their decision', 7);
    }
    // The yes.
    const lists = checklists(c, stageId);
    const what = c.product === 'plan' ? 'Collect statements and documents for the plan'
      : 'Collect Social Security number, license, beneficiaries and documents';
    if (sorting && lists.length) return `
      <div class="field-group"><label class="checkitem"><input type="checkbox" id="of-lists" checked>
        Start the ${esc(lists.map(t => t.name).join(' and '))} checklist</label>
        <div class="hint">Its first step is gathering what the application needs.</div></div>`;
    return stepField(c, what, 7);
  }
  // -> { patch, step } or { error }
  function askRead(c, stageId, sorting) {
    const today = F().today();
    const patch = {};
    if (stageId === 'uncovered') {
      const d = val('of-review');
      if (!d) return { error: 'Pick the date it comes back up' };
      if (d < today) return { error: 'The review date has to be ahead of today' };
      Object.assign(patch, { reviewAt: d, lead: false, alongside: null, meetingAt: null });
      return { patch: patch };
    }
    if (stageId === 'pres-sched') {
      const d = val('of-meeting');
      if (!d) return { error: 'When is the presentation?' };
      if (d < today) return { error: 'That date has passed. If it already happened, move it to Presented, Deciding' };
      patch.meetingAt = d;
      return { patch: patch, meeting: d };
    }
    if (el('of-wait')) {
      patch.waitingOn = val('of-wait') || null;
      if (patch.waitingOn === 'other') {
        if (!U().noteText('of-wait-note')) return { error: NO_NOTE };
        patch.waitingNote = U().noteRead('of-wait-note');
      }
    }
    if (stageId === 'pres-ran' && el('of-seen')) {
      const d = val('of-seen');
      if (d > today) return { error: 'They cannot have seen their numbers in the future' };
      if (d || sorting) patch.firstPresentedAt = d || null;
    }
    const lists = el('of-lists') && el('of-lists').checked;
    const title = val('of-step'), due = val('of-step-due');
    if (!title && !lists && !stepAfter(c)) return { error: 'What happens next, and by when?' };
    if (title && !due) return { error: 'The next step needs a date' };
    return { patch: patch, lists: lists, step: title ? { title: title, due: due } : null };
  }

  // ── tasks this file makes ─────────────────────────────────
  function addStep(c, title, due, extra) {
    return T().addTask(Object.assign({
      title: title, dueDate: due, category: 'Follow-up',
      assigneeUid: c.agentUid, assigneeName: c.agentName || '',
      relatedType: 'case', relatedId: c.recordId,
      relatedLabel: (c.clientName || nameOf(c)) + ' · ' + SC().productName(c.product),
      contactId: c.contactId || null, householdId: F().householdIdOf(c)
    }, extra || {}));
  }
  const meetingTask = (c) => T().open().find(t => t.kind === 'opp-meeting' && t.relatedId === c.recordId) || null;
  function putMeeting(c, date, word) {
    const t = meetingTask(c);
    if (t) { T().saveTask({ id: t.id, dueDate: date }); return; }
    addStep(c, (word || 'Presentation') + ': ' + nameOf(c), date, { kind: 'opp-meeting', category: 'Meeting prep' });
  }

  /* ── one lead per household ──
     Asked, never enforced: the rule has honest exceptions and the advisor
     is the one who knows. While sorting, two cards already under way are
     simply a fact, so nothing is asked. */
  function needsGate(c, stageId) {
    if (stageId === 'uncovered' || c.lead || c.alongside) return null;
    return F().activeLead(c);
  }
  function gateHtml(c, lead) {
    const landed = !!(lead.closedAt || lead.pendingClose);
    const canSwap = F().isFront(lead);
    return `<div class="of-gate">
      <b>${esc(nameOf(lead))}</b> is this family’s lead right now (${esc(landed ? 'funded, no Funding Meeting recorded' : P().stageLabel(lead.product, F().stage(lead)))}).
      One at a time is the rule. Which is it?
      ${landed ? `<label class="of-opt"><input type="radio" name="of-gate" value="met"> We already had their Funding Meeting, so this one is next</label>` : ''}
      ${canSwap ? `<label class="of-opt"><input type="radio" name="of-gate" value="swap"> This one is the lead now. ${esc(nameOf(lead))} goes back to Identified</label>` : ''}
      <label class="of-opt"><input type="radio" name="of-gate" value="both"> Both run at once, because of:
        <select id="of-along" aria-label="Why both run at once"><option value="">Pick a reason</option>${F().ALONGSIDE.map(a => `<option>${esc(a)}</option>`).join('')}</select></label>
      <div id="of-along-other" class="of-other" hidden><label class="lbl">Why both at once?</label>${U().noteEditor({ id: 'of-along-note',
        value: c.alongsideNote || '', minHeight: '84px', placeholder: 'For example: they asked for both in the meeting' })}</div>
      <div class="hint">Neither? Cancel, and it waits at Identified for the Funding Meeting or the next review.</div>
    </div>`;
  }
  // -> { patch, before() } or { error }
  function gateRead(c, lead) {
    const pick = document.querySelector('input[name="of-gate"]:checked');
    if (!pick) return { error: 'Pick how this runs with the family’s lead' };
    if (pick.value === 'both') {
      const why = val('of-along');
      if (!why) return { error: 'Pick why both run at once' };
      if (why !== 'Other') return { patch: { alongside: why } };
      if (!U().noteText('of-along-note')) return { error: 'Type why both run at once, or pick one of the others' };
      return { patch: { alongside: why, alongsideNote: U().noteRead('of-along-note') } };
    }
    if (pick.value === 'met') return { patch: { lead: true },
      before: () => SD().patchFlow(lead.recordId, { fundingMeetingAt: F().today() }) };
    return { patch: { lead: true }, before: () => SD().setPipelineStage(lead.recordId, 'uncovered', {
      lead: false, alongside: null, meetingAt: null,
      reviewAt: F().reviewDate(F().householdIdOf(lead)) }) };
  }

  // ── moving a card ─────────────────────────────────────────
  const ASKS = { uncovered: 1, interested: 1, 'pres-sched': 1, 'pres-ran': 1, application: 1, 'gather-docs': 1 };
  function commit(id, stageId, a, gate) {
    const c = SD().caseById(id);
    const patch = Object.assign({}, a.patch || {}, (gate && gate.patch) || {});
    // Nobody else is leading, so this one is. That is all "lead" means.
    if (stageId !== 'uncovered' && !c.lead && !c.alongside && patch.lead === undefined && !patch.alongside) {
      if (F().activeLead(c)) patch.alongside = 'Already under way';
      else patch.lead = true;
    }
    const met = meetingTask(c);
    return Promise.resolve(gate && gate.before ? gate.before() : null)
      .then(() => SD().setPipelineStage(id, stageId, patch))
      .then(row => {
        // The booked presentation is behind them, one way or another.
        if (met && stageId !== 'pres-sched') T().toggleDone(met.id);
        if (a.meeting) putMeeting(row, a.meeting);
        if (a.step) addStep(row, a.step.title, a.step.due);
        if (a.lists) checklists(row, stageId).forEach(t => RWG.wf.launch(t.id, { caseRecord: row }));
        return row;
      });
  }
  /* Every ordinary move comes through here — the arrows, a drag, the
     window's stage picker. It asks only where the design says a card needs
     something, and only when the answer is not already on the card. */
  function move(id, stageId) {
    const c = SD().caseById(id); if (!c) return;
    const from = F().stage(c);
    if (from === stageId && !F().needsSort(c)) {
      if (stageId !== 'uncovered') return;                 // re-dropped where it was
    }
    const go = (a) => commit(id, stageId, a || {})
      .then(() => { closeAll(); RWG.app.renderMain(); if (RWG.wfPrompt) RWG.wfPrompt(id); })
      .catch(fail('Could not move it'));
    const settled = !F().isOpen(c);
    const back = !F().isFront(c) && P().bucketOf(c.product, stageId) === 'Submitted';   // shuffling inside Submitted
    const lead = settled || back ? null : needsGate(c, stageId);
    const listAsks = P().bucketOf(c.product, stageId) === 'Submitted' && checklists(c, stageId).length;
    if (settled) { SD().setPipelineStage(id, stageId).then(() => RWG.app.renderMain()).catch(fail('Could not move it')); return; }
    if (!lead && (back || listAsks || !ASKS[stageId])) { go(); return; }

    const label = P().stageLabel(c.product, stageId);
    const yes = P().bucketOf(c.product, stageId) === 'Submitted';
    const ask = ASKS[stageId] && !listAsks;
    modal({
      title: esc(stageId === 'uncovered' ? 'Not its turn yet' : label),
      sub: esc(nameOf(c)) + ' · ' + esc(SC().productName(c.product))
        + (yes ? '. They said yes, so it counts as submitted this week, for good.' : ''),
      body: (lead ? gateHtml(c, lead) : '') + (ask ? askHtml(c, stageId) : ''),
      foot: cancel + `<button class="btn btn-gold" data-action="of-move-save" data-id="${esc(id)}" data-stage="${esc(stageId)}"
        data-ask="${ask ? 1 : ''}">${stageId === 'uncovered' ? 'Set the date' : 'Move it'}</button>`
    });
  }

  // ── not going ahead ───────────────────────────────────────
  function noModal(id) {
    const c = SD().caseById(id); if (!c) return;
    if (!F().isOpen(c)) { U().toast('This one is already ' + (c.state === 'Lost' ? 'lost' : 'funded')); return; }
    const client = F().isClient(c);
    const hhId = F().householdIdOf(c);
    modal({
      title: 'Not going ahead',
      sub: esc(nameOf(c)) + ' · ' + esc(SC().productName(c.product)),
      body: `
        <div class="field-group"><label class="lbl" for="of-no-why">Why?</label>
          <select id="of-no-why">${reasonOpts('Pick a reason')}</select></div>
        <div class="field-group"><label class="lbl" for="of-no-note">Note (optional)</label>
          <input id="of-no-note" placeholder="In their words, if you can"></div>
        <div class="field-group"><label class="lbl">Are they already a client?</label>
          <label class="of-opt"><input type="radio" name="of-client" value="1" ${client ? 'checked' : ''}> Yes. It goes back to Identified, and we raise it again</label>
          <label class="of-opt"><input type="radio" name="of-client" value="" ${client ? '' : 'checked'}> Not yet. It goes to Team Review, and the team decides</label></div>
        <div class="of-only-client">${dateField('of-review', 'Raise it again on',
          F().nextReview(hhId) || F().addDays(F().today(), 91), F().nextReview(hhId) ? 'This family’s next client review.' : '')}</div>`,
      foot: cancel + `<button class="btn btn-gold" data-action="of-no-save" data-id="${esc(id)}">Save</button>`
    });
  }

  // ── Team Review decisions ─────────────────────────────────
  function backModal(id) {
    const c = SD().caseById(id); if (!c) return;
    const s = F().stage(c);
    modal({
      title: 'Back on the board',
      sub: esc(nameOf(c)) + ' comes back when a meeting is booked.',
      body: dateField('of-meeting', 'Meeting date <span style="color:var(--bad)">*</span>', '',
        s === 'pres-ran' ? 'This is its one extension. It has until a week after this meeting.'
          : (F().isFront(c) ? 'It goes to Presentation Scheduled.' : 'It stays in ' + esc(P().stageLabel(c.product, s)) + ', with until a week after this meeting.')),
      foot: cancel + `<button class="btn btn-gold" data-action="of-back-save" data-id="${esc(id)}">Bring it back</button>`
    });
  }
  function laterModal(id) {
    const c = SD().caseById(id); if (!c) return;
    modal({ title: 'Back to Identified', sub: esc(nameOf(c)) + ' waits there until this date.',
      body: askHtml(c, 'uncovered'),
      foot: cancel + `<button class="btn btn-gold" data-action="of-later-save" data-id="${esc(id)}">Save</button>` });
  }

  // ── small pieces the board, the lists and the window share ─
  function starBtn(c) {
    const on = F().starred(c);
    return `<button type="button" class="of-star${on ? ' on' : ''}" data-action="of-star" data-id="${esc(c.recordId)}"
      aria-pressed="${on}" aria-label="Hit List" title="${on ? 'On this week’s Hit List. Click to take it off' : 'Put it on this week’s Hit List'}">${on ? '★' : '☆'}</button>`;
  }
  const tone = (left) => left <= 3 ? 'of-red' : left <= 7 ? 'of-amber' : '';
  function limitText(c) {
    const l = F().limit(c); if (!l) return null;
    if (l.kind === 'behind') return { t: 'After ' + nameOf(l.lead), cls: '', tip: 'Waits for the lead’s Funding Meeting, or the next review' };
    if (l.kind === 'leadlost') return { t: 'Pick a new lead by ' + nice(l.due), cls: 'of-red',
      tip: nameOf(l.lead) + ' was lost and they are not a client yet. Move one forward, or it goes to Team Review' };
    if (l.kind === 'nodate') return { t: 'Needs a review date', cls: 'of-red', tip: 'Click to set one', act: 1 };
    if (l.kind === 'nomeeting') return { t: 'Needs a meeting date', cls: 'of-red', tip: 'Click to set one', act: 1 };
    if (l.kind === 'review') return l.left < 0 ? { t: 'Review was ' + nice(l.due), cls: 'of-red', tip: 'Set the next date, or open it', act: 1 }
      : { t: 'Back up ' + nice(l.due), cls: tone(l.left) === 'of-red' ? 'of-amber' : '', tip: 'Click to change the date', act: 1 };
    if (l.kind === 'meeting') return l.left < 0 ? { t: 'Met ' + nice(l.due) + '? Say what happened', cls: 'of-red', tip: 'Move it to where it stands now' }
      : { t: l.left === 0 ? 'Meeting today' : 'Meeting ' + nice(l.due), cls: '', tip: 'Click to change the date', act: 1 };
    return { t: l.left < 0 ? Math.abs(l.left) + 'd over' : l.left === 0 ? 'Last day' : l.left + 'd left', cls: tone(l.left),
      tip: (l.kind === 'extended' ? 'Extended to ' : 'Until ') + nice(l.due) + ', then Team Review' };
  }
  function limitChip(c) {
    if (F().needsSort(c)) return `<button type="button" class="of-chip of-amber" data-action="of-sort" data-id="${esc(c.recordId)}" title="Five quick questions put it in the right stage">Not sorted yet</button>`;
    const x = limitText(c); if (!x) return '';
    return x.act
      ? `<button type="button" class="of-chip ${x.cls}" data-action="of-redate" data-id="${esc(c.recordId)}" title="${esc(x.tip)}">${esc(x.t)}</button>`
      : `<span class="of-chip ${x.cls}" title="${esc(x.tip)}">${esc(x.t)}</span>`;
  }
  function stepLine(c, idx) {
    const t = F().nextStep(c, idx);
    if (t) {
      const late = t.dueDate && t.dueDate < F().today();
      return `<div class="of-next${late ? ' late' : ''}" data-action="tk-edit" data-id="${esc(t.id)}" title="${esc(t.title)}">
        <span class="w">${esc(t.title)}</span><span class="d">${t.dueDate ? nice(t.dueDate) : 'no date'}</span></div>`;
    }
    return F().wantsStep(c) ? `<div class="of-next none" data-action="tk-new" data-case="${esc(c.recordId)}"
      ${c.contactId ? `data-contact="${esc(c.contactId)}"` : ''} title="Add the next step"><span class="w">No next step</span><span class="d">＋</span></div>` : '';
  }
  function facts(c) {
    const out = [];
    if (c.lead && F().leadActive(c)) out.push('<span class="of-chip of-gold" title="The one this family is working on now">Lead</span>');
    else if (c.alongside && F().isOpen(c) && F().stage(c) !== 'uncovered') out.push(`<span class="of-chip" title="Running at the same time as the family’s lead: ${esc(alongText(c))}"><span class="of-cut">Alongside: ${esc(alongText(c, 60))}</span></span>`);
    if (c.waitingOn) out.push(`<span class="of-chip" title="Waiting on: ${esc(waitText(c))}"><span class="of-cut">${esc(waitText(c, 60))}</span></span>`);
    if (c.saidNoAt && F().stage(c) === 'uncovered') out.push(`<span class="of-chip" title="They said no ${esc(nice(F().keyOf(c.saidNoAt)))}">Said no: ${esc(String(c.saidNoReason || '').split(' — ')[0])}</span>`);
    return out.join('');
  }
  const fundingBtn = (c) => F().wantsFunding(c)
    ? `<button class="btn btn-quiet btn-sm of-fund" data-action="of-funding" data-id="${esc(c.recordId)}"
        title="Record the meeting where you go over the account. It opens the next opportunity and books the next review">Funding Meeting</button>` : '';

  // ── lists: Hit List, Team Review, Sort ────────────────────
  const byAdvisor = (rows) => {
    const g = {};
    rows.forEach(c => { const n = c.agentName || 'No advisor'; (g[n] = g[n] || []).push(c); });
    return Object.keys(g).sort().map(n => ({ name: n, rows: g[n] }));
  };
  const placedOf = (c) => { const v = SC().placed(c); return v == null ? (SC().deriveCase(c).annualizedPremium || Number(c.amount) || 0) : v; };
  const oppCell = (c) => `<td><button type="button" class="of-link" data-action="cs-open" data-id="${esc(c.recordId)}">${esc(nameOf(c))}</button>
      <div class="cell-sub">${c.title && c.clientName ? esc(c.clientName) + ' · ' : ''}${esc(SC().productName(c.product))}</div></td>`;
  function listCard(title, sub, head, groups, row, empty) {
    if (!groups.length) return `<div class="card"><div class="empty" style="padding:52px 16px"><h3>${esc(empty[0])}</h3><p>${esc(empty[1])}</p></div></div>`;
    return `<div class="card flush of-list"><div class="list-head"><span class="t">${esc(title)}</span><span class="s">${esc(sub)}</span></div>
      <div class="table-wrap"><table class="data"><thead><tr>${head}</tr></thead>
      ${groups.map(g => `<tbody><tr class="of-who"><td colspan="9">${esc(g.name)} <span>${g.rows.length}</span></td></tr>${g.rows.map(row).join('')}</tbody>`).join('')}
      </table></div></div>`;
  }
  function hitHtml(rows) {
    const idx = F().stepIndex();
    rows = rows.slice().sort((a, b) => placedOf(b) - placedOf(a));
    const total = rows.reduce((n, c) => n + (Number(SC().caseRevenue(c)) || 0), 0);
    return listCard('This week’s Hit List', rows.length + ' picked, week of ' + nice(F().thisMonday()) + ', ' + U().money(Math.round(total)) + ' in revenue. Stars clear every Monday',
      '<th></th><th>Opportunity</th><th>Stage</th><th class="num">Premium / assets</th><th class="num">Revenue</th><th>Waiting on</th><th>Next step</th><th>Limit</th>',
      byAdvisor(rows), c => `<tr><td>${starBtn(c)}</td>${oppCell(c)}
        <td>${esc(P().stageLabel(c.product, F().stage(c)))}</td>
        <td class="num">${U().money(placedOf(c))}</td><td class="num">${U().money(Math.round(SC().caseRevenue(c)))}</td>
        <td class="of-why" title="${esc(waitText(c))}">${esc(waitText(c, 80)) || '<span class="muted">nothing</span>'}</td>
        <td class="of-step-cell">${stepLine(c, idx) || '<span class="muted">none yet</span>'}</td><td>${limitChip(c)}</td></tr>`,
      ['Nothing on the Hit List yet', 'Click the ☆ on any card to put it on this week’s list. It clears every Monday, so each week is a fresh pick.']);
  }
  function teamHtml(rows, isAdmin) {
    return listCard('Team Review', rows.length + ' to decide. Clear this list every Monday',
      '<th>Opportunity</th><th>Came from</th><th class="num">Premium / assets</th><th>Why it is here</th><th>Decide</th>',
      byAdvisor(rows), c => {
        const used = F().stage(c) === 'pres-ran' && c.extendedUntil;
        return `<tr>${oppCell(c)}<td>${esc(P().stageLabel(c.product, F().stage(c)))}</td>
        <td class="num">${U().money(placedOf(c))}</td><td class="of-why">${esc(F().teamReason(c))}</td>
        <td><div class="of-acts">
          <button class="btn btn-ghost btn-sm" data-action="of-back" data-id="${esc(c.recordId)}" ${used ? 'disabled title="It already had its one extension"' : 'title="Needs a meeting date"'}>Meeting booked</button>
          <button class="btn btn-ghost btn-sm" data-action="of-later" data-id="${esc(c.recordId)}" title="Back to Identified, with a date">Identified</button>
          ${isAdmin ? `<button class="btn btn-ghost btn-sm pl-lost-x" data-action="pl-lost" data-id="${esc(c.recordId)}" title="Asks for the reason">Lost</button>` : ''}
        </div></td></tr>`;
      }, ['Nothing to decide', 'Cards land here when they pass their time limit, or when somebody who isn’t a client yet says no.']);
  }
  function sortHtml(rows) {
    return `<div class="card of-sortbar"><div><b>${rows.length} ${rows.length === 1 ? 'card has' : 'cards have'} not been sorted into the new stages.</b>
        <div class="cell-sub">Five questions each. Stop at the first yes. Use the name filter to see only yours.</div></div>
        <span class="topbar-spacer"></span>${rows.length ? '<button class="btn btn-gold" data-action="of-sort">Start sorting</button>' : ''}</div>`
      + listCard('Still to sort', '', '<th>Opportunity</th><th>Showing in</th><th class="num">Premium / assets</th><th></th>',
        byAdvisor(rows), c => `<tr>${oppCell(c)}<td>${esc(P().stageLabel(c.product, F().stage(c)))}</td>
          <td class="num">${U().money(placedOf(c))}</td>
          <td><button class="btn btn-ghost btn-sm" data-action="of-sort" data-id="${esc(c.recordId)}">Sort</button></td></tr>`,
        ['Everything is sorted', 'Every open card is in one of the new stages.']);
  }

  // ── sorting, one card at a time ───────────────────────────
  let queue = [], at = 0, pick = null, sorted = 0;
  function startSort(ids, firstId) {
    queue = ids.slice(); at = Math.max(0, queue.indexOf(firstId)); pick = null; sorted = 0;
    if (!queue.length) { U().toast('Everything is sorted'); return; }
    paintSort();
  }
  const QUESTIONS = (c) => [
    [yesStage(c), 'They agreed to move forward', P().stageLabel(c.product, F().isFront(c) ? yesStage(c) : F().stage(c))],
    ['pres-sched', 'A meeting is booked', 'Presentation Scheduled'],
    ['pres-ran', 'They have seen their own numbers', 'Presented, Deciding'],
    ['interested', 'They asked to talk about it', 'Interested'],
    ['uncovered', 'None of these yet', 'Identified'],
    ['team', 'It looks lost', 'Team Review']
  ];
  function paintSort() {
    while (at < queue.length) {                             // sorted by someone else meanwhile
      const x = SD().caseById(queue[at]);
      if (x && F().needsSort(x)) break;
      at++; pick = null;
    }
    const c = queue[at] && SD().caseById(queue[at]);
    if (!c) {
      const board = RWG.modules.get('pipeline');
      if (board && board.state.mode === 'sort' && !F().toSort().length) board.state.mode = 'board';
      closeAll(); RWG.app.renderMain();
      U().toast(F().toSort().length ? sorted + ' sorted. ' + F().toSort().length + ' still to go' : 'Everything is sorted', true);
      return;
    }
    const lead = pick && pick !== 'team' && needsGate(c, pick);
    const note = RWG._casesModule ? RWG._casesModule.clip(RWG._casesModule.detailsPreview(c.details), 160) : '';
    const wasHit = c.stageId === 'hit-list';
    modal({
      at: el('modal-mount'), size: '', title: esc(nameOf(c)),
      sub: `${at + 1} of ${queue.length} · ${c.title && c.clientName ? esc(c.clientName) + ' · ' : ''}${esc(SC().productName(c.product))} · ${U().money(placedOf(c))} · ${esc(c.agentName || '')}
        <br>Was in ${esc(wasHit ? 'Hit List' : P().stageLabel(c.product, F().stage(c)))}${c.openedWeek ? ', opened ' + nice(c.openedWeek) : ''}${note ? '<br>' + esc(note) : ''}`,
      body: `<div class="lbl">Stop at the first one that is true</div>
        <div class="of-qs">${QUESTIONS(c).map(q => `<button type="button" class="of-q${pick === q[0] ? ' on' : ''}" data-action="of-pick" data-stage="${esc(q[0])}">
          <span>${esc(q[1])}</span><span class="to">${esc(q[2])}</span></button>`).join('')}</div>
        ${pick === 'team' ? `<div class="field-group"><label class="lbl" for="of-no-why">Why does it look lost?</label><select id="of-no-why">${reasonOpts('Pick a reason')}</select></div>`
          : pick ? askHtml(c, pick, true) : ''}
        ${lead ? `<div class="hint">This family’s lead is ${esc(nameOf(lead))}. This one will show as running alongside it.</div>` : ''}
        ${pick && pick !== 'team' ? `<label class="checkitem" style="margin-top:12px"><input type="checkbox" id="of-star-it" ${wasHit || F().starred(c) ? 'checked' : ''}> ★ On this week’s Hit List</label>` : ''}`,
      foot: `<button class="btn btn-ghost" data-action="close-modal">Stop here</button><span class="topbar-spacer"></span>
        <button class="btn btn-quiet" data-action="of-skip">Skip</button>
        <button class="btn btn-gold" data-action="of-sort-save" ${pick ? '' : 'disabled'}>Save and next</button>`
    });
  }

  // ── the Funding Meeting, and every review after it ────────
  /* Same window, because it is the same moment: you sat down with a client,
     so what opens next and when do we sit down again? */
  function meetingModal(c, kind) {
    const hhId = F().householdIdOf(c);
    const waiting = F().family(c).concat(kind === 'review' ? [c] : [])
      .filter(x => F().isOpen(x) && F().stage(x) === 'uncovered');
    const ideas = F().suggest(c, kind === 'review' ? 'review' : 'funding');
    const next = F().nextReview(hhId);
    modal({
      title: kind === 'review' ? 'Client review held' : 'Funding Meeting',
      sub: kind === 'review' ? 'What opens next, and when do you meet again?'
        : esc(nameOf(c)) + '. You went over the account. What opens next?',
      size: '',
      body: `
        ${kind === 'review' ? '' : dateField('of-met', 'When did you meet?', F().today())}
        ${waiting.length ? `<div class="field-group"><label class="lbl">Open one now?</label>
          ${waiting.map(w => `<label class="of-opt"><input type="radio" name="of-open" value="${esc(w.recordId)}"> ${esc(nameOf(w))} <span class="cell-sub">${esc(SC().productName(w.product))}</span></label>`).join('')}
          <label class="of-opt"><input type="radio" name="of-open" value="" checked> Not today. They wait for the next review</label></div>` : ''}
        ${ideas.length ? `<div class="field-group"><label class="lbl">What usually comes next</label>
          ${ideas.map(i => `<label class="of-opt"><input type="checkbox" data-of-add="${esc(i.product)}"> ${esc(SC().productName(i.product))}${i.why ? ` <span class="cell-sub">${esc(i.why)}</span>` : ''}</label>`).join('')}
          <div class="hint">Tick only what fits this client. It goes to Identified.</div></div>` : ''}
        ${hhId ? dateField('of-review', 'Next client review', next || F().reviewDate(hhId),
            (waiting.length ? 'Every quarter while something is waiting.' : 'Nothing waiting: two or three times a year, for referrals and family.')
            + ' ' + esc((c.agentName || '').split(' ')[0]) + ' books it, and the packet goes to the case manager.')
          : '<div class="hint">Attach this opportunity to a household to book their client reviews.</div>'}`,
      foot: cancel + `<button class="btn btn-gold" data-action="of-met-save" data-id="${esc(c.recordId)}" data-kind="${kind}">Save</button>`
    });
  }
  /* One open review per family. Booking a second only moves the first. */
  function scheduleReview(hhId, date, who) {
    const day = (n) => { const d = F().addDays(date, n); return d < F().today() ? F().today() : d; };
    const due = { confirm: day(-21), packet: day(-7), run: date };
    const open = F().reviewTasks(hhId);
    const run = open.find(t => t.workflowStepId === F().REVIEW_STEP);
    if (run) {
      if (run.dueDate !== date) open.filter(t => t.workflowId === run.workflowId && due[t.workflowStepId])
        .forEach(t => T().saveTask({ id: t.id, dueDate: due[t.workflowStepId] }));
      return run.workflowId;
    }
    const pc = H().isStarted() ? H().primaryContact(hhId) : null;
    const r = RWG.wf.launch(F().REVIEW_TPL, { householdId: hhId, contactId: pc && pc.id, due: due,
      assignees: { confirm: who, run: who } });
    return r && r.id;
  }
  // Called by the task engine when a checklist step is ticked.
  function stepDone(t) {
    if (t.workflowTemplate === F().REVIEW_TPL && t.workflowStepId === F().REVIEW_STEP && t.householdId) {
      if (!t.spawnedNext) {
        t.spawnedNext = scheduleReview(t.householdId, F().reviewDate(t.householdId),
          { uid: t.assigneeUid, name: t.assigneeName || '' }) || 'none';
      }
      const fam = F().casesOf(t.householdId);
      const c = fam.filter(x => x.closedAt).sort((a, b) => String(b.closedAt).localeCompare(String(a.closedAt)))[0] || fam[0];
      if (c) setTimeout(() => meetingModal(c, 'review'), 0);
      else U().toast('Next client review: ' + nice(F().nextReview(t.householdId)), true);
    }
    if (t.workflowTemplate === 'onboarding' && t.workflowStepId === 'first-review' && t.householdId) {
      const c = F().casesOf(t.householdId).find(F().wantsFunding);
      if (c) setTimeout(() => meetingModal(c, 'funding'), 0);
    }
  }
  RWG.flowDo = { stepDone: stepDone, scheduleReview: scheduleReview };

  // ── the block inside the opportunity window ───────────────
  /* Two parts on purpose. The top is redrawn on every click; the notes box
     under it never is, so a star or a new lead cannot take half a sentence
     with it, and the "Unsaved changes" question still knows what was typed. */
  function windowBlock(c) {
    if (!c || (!F().isOpen(c) && !F().wantsFunding(c))) return '';
    const other = c.waitingOn === 'other' && F().isOpen(c) && F().stage(c) !== 'uncovered';
    return `<div class="of-win" id="of-win" data-id="${esc(c.recordId)}" data-other="${other ? 1 : ''}">
      <div class="of-win-top" id="of-win-top">${windowTop(c, other)}</div>
      <div class="of-other" id="of-win-other" ${other ? '' : 'hidden'}>${winNote(c)}</div>
    </div>`;
  }
  const winNote = (c) => `<label class="lbl">Notes</label>${waitNote('of-win-note', c)}<div class="hint">Saved when you press Save.</div>`;
  function windowTop(c, other) {
    const open = F().isOpen(c);
    const l = open && !F().needsSort(c) ? F().limit(c) : null;
    const team = open ? F().teamReason(c) : null;
    const line = [];
    if (c.firstPresentedAt) line.push('First presented ' + nice(c.firstPresentedAt));
    if (c.saidNoAt) line.push('Said no ' + nice(F().keyOf(c.saidNoAt)) + (c.saidNoReason ? '. ' + plain(c.saidNoReason) : ''));
    if (l && l.due && l.kind !== 'review' && l.kind !== 'meeting') line.push((l.kind === 'extended' ? 'Extended to ' : 'Time limit ') + nice(l.due));
    const active = open && F().stage(c) !== 'uncovered';
    if (active && !c.lead && c.alongside === 'Other') line.push('Both at once: ' + alongText(c));   // the chip is cut, this is not
    const on = (w) => other ? w.id === 'other' : c.waitingOn === w.id;
    return `
      ${team ? `<div class="of-why"><b>In Team Review:</b> ${esc(team)}</div>` : ''}
      <div class="of-win-row">${open ? starBtn(c) : ''}${limitChip(c)}${facts(c)}
        ${active && !c.lead && !F().needsSort(c) ? `<button type="button" class="of-chip" data-action="of-lead" data-id="${esc(c.recordId)}" title="This is the one the family is working on now">Make it the lead</button>` : ''}
        <span class="topbar-spacer"></span>${fundingBtn(c)}</div>
      ${active ? `<div class="of-win-row"><span class="cell-sub">Waiting on</span>${F().WAITING.map(w =>
        `<button type="button" class="of-chip${on(w) ? ' of-gold' : ''}" aria-pressed="${on(w)}" data-action="of-wait" data-id="${esc(c.recordId)}" data-w="${w.id}">${esc(w.label)}</button>`).join('')}</div>` : ''}
      ${line.length ? `<div class="cell-sub">${esc(line.join(' · '))}</div>` : ''}`;
  }
  function refreshWin(id) {
    const b = el('of-win');
    if (b && b.dataset.id === id) el('of-win-top').innerHTML = windowTop(SD().caseById(id), !!b.dataset.other);
  }
  // What the open window says about waiting, for its Save button.
  function waitingDraft() {
    const b = el('of-win');
    if (!b || !b.dataset.other) return {};
    if (!U().noteText('of-win-note')) return { error: NO_NOTE };
    return { waitingOn: 'other', waitingNote: U().noteRead('of-win-note') };
  }

  RWG.flowUI = { move, starBtn, limitChip, stepLine, facts, fundingBtn, windowBlock, waitingDraft, waitText,
    hitHtml, teamHtml, sortHtml, startSort };

  // ── actions ───────────────────────────────────────────────
  const done = (msg) => { closeAll(); RWG.app.renderMain(); if (msg) U().toast(msg, true); };
  const nowISO = () => new Date().toISOString();
  const meId = () => { const m = RWG.auth.currentUser(); return (m && m.id) || null; };
  const reason = () => { const r = val('of-no-why'), n = val('of-no-note'); return r ? r + (n ? ' — ' + n : '') : ''; };

  RWG.modules.register({
    id: 'oppflow', title: 'Opportunity flow', enabled: true, roles: ['admin', 'agent'], nav: [],
    actions: {
      'of-star': (b) => {
        const c = SD().caseById(b.dataset.id); if (!c) return;
        const on = !F().starred(c);
        SD().patchFlow(c.recordId, { starWeek: on ? F().thisMonday() : null, starBy: on ? meId() : null }).catch(fail('Could not save'));
        refreshWin(c.recordId); RWG.app.renderMain();
      },
      'of-wait': (b) => {
        const c = SD().caseById(b.dataset.id); if (!c) return;
        const w = b.dataset.w, win = el('of-win'), box = el('of-win-other');
        if (w === 'other' && !win.dataset.other) {
          // Nothing is saved yet: "Other" with no words would tell nobody anything.
          win.dataset.other = '1'; box.hidden = false;
          refreshWin(c.recordId);
          el('of-win-note').focus();
          return;
        }
        // Every other answer saves on the click, and takes with it whatever
        // was typed under Other, so changing the answer never loses words.
        const patch = { waitingOn: (w === 'other' || (c.waitingOn === w && !win.dataset.other)) ? null : w };
        if (win.dataset.other && U().noteText('of-win-note')) patch.waitingNote = U().noteRead('of-win-note');
        win.dataset.other = ''; box.hidden = true;
        SD().patchFlow(c.recordId, patch).catch(fail('Could not save'));
        box.innerHTML = winNote(SD().caseById(c.recordId));   // saved, so nothing is left to warn about
        refreshWin(c.recordId); RWG.app.renderMain();
      },
      'of-lead': (b) => {
        const c = SD().caseById(b.dataset.id); if (!c) return;
        const old = F().activeLead(c);
        if (old && !confirm('Make this the lead?\n\n' + nameOf(old) + ' stays where it is and shows as running alongside.')) return;
        Promise.resolve(old ? SD().patchFlow(old.recordId, { lead: false, alongside: 'Already under way' }) : null)
          .then(() => SD().patchFlow(c.recordId, { lead: true, alongside: null }))
          .then(() => { refreshWin(c.recordId); RWG.app.renderMain(); }).catch(fail('Could not save'));
      },
      'of-redate': (b) => {
        const c = SD().caseById(b.dataset.id); if (!c) return;
        const s = F().stage(c);
        modal({ title: s === 'uncovered' ? 'When does it come back up?' : 'Presentation date', sub: esc(nameOf(c)),
          body: askHtml(c, s), foot: cancel + `<button class="btn btn-gold" data-action="of-redate-save" data-id="${esc(c.recordId)}">Save</button>` });
      },
      'of-redate-save': (b) => {
        const c = SD().caseById(b.dataset.id); if (!c) return;
        const s = F().stage(c), a = askRead(c, s);
        if (a.error) { U().toast(a.error); return; }
        SD().patchFlow(c.recordId, s === 'uncovered' ? { reviewAt: a.patch.reviewAt } : { meetingAt: a.patch.meetingAt })
          .then(row => { if (a.meeting) putMeeting(row, a.meeting); done('Date set'); }).catch(fail('Could not save'));
      },
      'of-move-save': (b) => {
        const c = SD().caseById(b.dataset.id); if (!c) return;
        const stageId = b.dataset.stage;
        const lead = needsGate(c, stageId);
        const gate = lead && document.querySelector('input[name="of-gate"]') ? gateRead(c, lead) : null;
        if (gate && gate.error) { U().toast(gate.error); return; }
        const a = b.dataset.ask ? askRead(c, stageId) : {};
        if (a.error) { U().toast(a.error); return; }
        commit(c.recordId, stageId, a, gate)
          .then(() => { done(); if (RWG.wfPrompt) RWG.wfPrompt(c.recordId); }).catch(fail('Could not move it'));
      },
      'of-no': (b) => noModal(b.dataset.id),
      'of-no-save': (b) => {
        const c = SD().caseById(b.dataset.id); if (!c) return;
        const why = reason(); if (!why) { U().toast('Pick a reason'); return; }
        const said = { saidNoAt: nowISO(), saidNoReason: why };
        const client = (document.querySelector('input[name="of-client"]:checked') || {}).value === '1';
        if (client) {
          const a = askRead(c, 'uncovered');
          if (a.error) { U().toast(a.error); return; }
          commit(c.recordId, 'uncovered', { patch: Object.assign(a.patch, said) })
            .then(() => done('Back to Identified until ' + nice(a.patch.reviewAt))).catch(fail('Could not save'));
        } else {
          SD().patchFlow(c.recordId, Object.assign(said, { teamReviewAt: nowISO(), teamReviewBy: meId(),
            teamReviewWhy: 'They said no. ' + plain(why), starWeek: null, sortedAt: c.sortedAt || nowISO() }))
            .then(() => { const m = meetingTask(c); if (m) T().toggleDone(m.id); done('In Team Review'); }).catch(fail('Could not save'));
        }
      },
      'of-back': (b) => backModal(b.dataset.id),
      'of-back-save': (b) => {
        const c = SD().caseById(b.dataset.id); if (!c) return;
        const a = askRead(c, 'pres-sched');
        if (a.error) { U().toast(a.error); return; }
        const s = F().stage(c), front = F().isFront(c);
        // Already presented, or already said yes: it holds its place and
        // gets until a week after the meeting. Anything earlier is booked.
        const stay = s === 'pres-ran' || !front;
        const patch = { meetingAt: a.meeting, teamDecidedAt: nowISO() };
        // Patched where it stands, not moved: a move would restart its clock.
        (stay
          ? SD().patchFlow(c.recordId, Object.assign(patch, { extendedUntil: F().addDays(a.meeting, F().GRACE),
              teamReviewAt: null, teamReviewBy: null, teamReviewWhy: null }))
              .then(row => putMeeting(row, a.meeting, 'Meeting'))
          : commit(c.recordId, 'pres-sched', { patch: patch, meeting: a.meeting }))
          .then(() => done('Back on the board')).catch(fail('Could not save'));
      },
      'of-later': (b) => laterModal(b.dataset.id),
      'of-later-save': (b) => {
        const c = SD().caseById(b.dataset.id); if (!c) return;
        const a = askRead(c, 'uncovered');
        if (a.error) { U().toast(a.error); return; }
        commit(c.recordId, 'uncovered', { patch: Object.assign(a.patch, { teamDecidedAt: nowISO() }) })
          .then(() => done('Identified until ' + nice(a.patch.reviewAt))).catch(fail('Could not save'));
      },
      'of-sort': (b) => {
        const agent = (RWG.modules.get('pipeline') || { state: {} }).state.agent;
        startSort(F().toSort().filter(c => SC().involves(c, agent) || c.recordId === b.dataset.id)
          .sort((x, y) => String(x.agentName).localeCompare(String(y.agentName))).map(c => c.recordId), b.dataset.id);
      },
      'of-pick': (b) => { pick = b.dataset.stage; paintSort(); },
      'of-skip': () => { at++; pick = null; paintSort(); },
      'of-sort-save': () => {
        const c = SD().caseById(queue[at]); if (!c || !pick) return;
        const next = () => { sorted++; at++; pick = null; RWG.app.renderMain(); paintSort(); };
        if (pick === 'team') {
          const why = reason(); if (!why) { U().toast('Pick a reason'); return; }
          SD().patchFlow(c.recordId, { sortedAt: nowISO(), teamReviewAt: nowISO(), teamReviewBy: meId(), teamReviewWhy: 'Looks lost. ' + plain(why) })
            .then(next).catch(fail('Could not save'));
          return;
        }
        const a = askRead(c, pick, true);
        if (a.error) { U().toast(a.error); return; }
        // Said yes some time ago, and nobody knows when they saw the numbers.
        if (pick === yesStage(c) && F().stage(c) !== 'pres-ran') a.patch.firstPresentedAt = c.firstPresentedAt || null;
        const star = el('of-star-it') && el('of-star-it').checked;
        a.patch.starWeek = star ? F().thisMonday() : null; a.patch.starBy = star ? meId() : null;
        // Already sitting further along on the planning board: a yes keeps it there.
        const to = (pick === yesStage(c) && !F().isFront(c)) ? F().stage(c) : pick;
        commit(c.recordId, to, a).then(next).catch(fail('Could not save'));
      },
      'of-funding': (b) => { const c = SD().caseById(b.dataset.id); if (c) meetingModal(c, 'funding'); },
      'of-met-save': (b) => {
        const c = SD().caseById(b.dataset.id); if (!c) return;
        const kind = b.dataset.kind, hhId = F().householdIdOf(c);
        const met = kind === 'review' ? null : val('of-met');
        if (kind !== 'review' && (!met || met > F().today())) { U().toast('When did you meet?'); return; }
        const date = val('of-review');
        if (hhId && (!date || date <= F().today())) { U().toast('Pick a date ahead for the next client review'); return; }
        const openId = (document.querySelector('input[name="of-open"]:checked') || {}).value || '';
        const add = Array.prototype.map.call(document.querySelectorAll('[data-of-add]:checked'), x => x.dataset.ofAdd);
        const last = String(c.clientName || '').trim().split(/\s+/).pop() || 'Client';
        Promise.resolve(met ? SD().patchFlow(c.recordId, { fundingMeetingAt: met }) : null)
          .then(() => Promise.all(add.map(p => SD().saveCase({
            agentUid: c.agentUid, agentName: c.agentName, coCreditUids: c.coCreditUids, coCreditNames: c.coCreditNames,
            clientName: c.clientName, contactId: c.contactId || null, householdId: hhId,
            product: p, source: 'current', state: 'Opened', stageId: 'uncovered', amount: 0, aum: 0,
            title: last + ': ' + SC().productName(p), reviewAt: date || null }))))
          .then(() => {
            if (hhId) scheduleReview(hhId, date, { uid: c.agentUid, name: c.agentName || '' });
            // The onboarding step that asked for this meeting is answered.
            const ob = met && T().open().find(t => t.workflowTemplate === 'onboarding' && t.workflowStepId === 'first-review' && t.householdId === hhId);
            if (ob) T().toggleDone(ob.id);
            done(hhId ? 'Next client review: ' + nice(date) : 'Funding Meeting recorded');
            if (openId) move(openId, 'interested');
          }).catch(fail('Could not save'));
      },
      'of-review': (b) => {
        const h = H().household(b.dataset.hh); if (!h) return;
        modal({ title: 'Next client review', sub: esc(h.name),
          body: dateField('of-review', 'Review date', F().nextReview(h.id) || F().reviewDate(h.id),
            F().waitingFor(h.id).length ? 'Every quarter while something is waiting.' : 'Two or three times a year when nothing is waiting.'),
          foot: cancel + `<button class="btn btn-gold" data-action="of-review-save" data-hh="${esc(h.id)}">Save</button>` });
      },
      'of-review-save': (b) => {
        const h = H().household(b.dataset.hh); if (!h) return;
        const d = val('of-review');
        if (!d || d <= F().today()) { U().toast('Pick a date ahead'); return; }
        const me = RWG.auth.currentUser();
        scheduleReview(h.id, d, h.advisorUid ? { uid: h.advisorUid, name: h.advisorName || '' } : { uid: me.id, name: me.name || '' });
        done('Next client review: ' + nice(d));
      }
    },
    render() { return ''; }
  });
})();
