/* ============================================================
   RWG Platform — Opportunity flow (the January 2027 stages)

   Approved by Carlos 23 Dec '26; the rules start Monday 4 Jan '27.
   The one-page design is 1 Apps/_specs/CRM Stages - Final Design
   for Approval (2026-12-23).html, and this file is that page in code.

   This is the only place that decides:
     · how long a card may sit in a stage, and what happens then
     · which cards are in front of the team (Team Review)
     · which opportunity is the household's lead
     · what is on this week's Hit List
     · what usually comes next, and when the next client review is

   It reads. It never writes a case by itself: a card past its limit
   is SHOWN in Team Review because of what the date says, not because
   something ran overnight and moved it. Nothing here can send a card
   to Lost — a person does that, after the conversation.
   ============================================================ */
window.RWG = window.RWG || {};

RWG.flow = (function () {
  const P  = () => RWG.pipelines;
  const SD = () => RWG.scorecardData;
  const SC = () => RWG.scorecard;
  const H  = () => RWG.hh;
  const T  = () => RWG.tasks;

  // The clock on every card already in the book starts here, never earlier:
  // nobody is late against a rule that did not exist yet.
  const RULES_START = '2027-01-04';

  const DAYS = { interested: 14, 'pres-ran': 30, application: 14, 'gather-docs': 14 };
  const GRACE = 7;              // after a meeting or review date passes: a week to record what happened
  const LEAD_LOST_DAYS = 7;
  const REVIEW_WAITING = 91;    // something still waiting: every quarter
  const REVIEW_QUIET = 122;     // nothing waiting: about three times a year
  const REVIEW_TPL = 'annual-review';   // the id it was born with; the name is Client Review
  const REVIEW_STEP = 'run';

  const WAITING = [
    { id: 'client',     label: 'Client decision' },
    { id: 'spouse_cpa', label: 'Spouse or CPA' },
    { id: 'docs',       label: 'Documents' },
    { id: 'numbers',    label: 'Revised numbers from us' },
    { id: 'price',      label: 'Price objection' },
    { id: 'other',      label: 'Other' }                // says what in waitingNote, never blank
  ];
  const waitingLabel = (id) => (WAITING.find(w => w.id === id) || {}).label || '';

  // What earns a second opportunity its place beside the lead.
  const ALONGSIDE = ['Retirement or DROP exit', 'Maturing annuity or CD', 'Term conversion deadline',
    'Health change', 'Another hard date', 'Other'];        // Other says why in alongsideNote, never blank

  // ── days, as Eastern calendar dates ───────────────────────
  // Turning a moment into an Eastern date is slow enough to feel on a full
  // board, and its answer never changes: today holds for the minute, a stamp
  // holds for good.
  let nowMin = 0, nowKey = '';
  function today() {
    const m = Math.floor(Date.now() / 60000);
    if (m !== nowMin) { nowKey = SC().todayKey(); nowMin = m; }
    return nowKey;
  }
  const keys = new Map();
  const ms = (key) => Date.UTC(+key.slice(0, 4), +key.slice(5, 7) - 1, +key.slice(8, 10));
  const addDays = (key, n) => new Date(ms(key) + n * 86400000).toISOString().slice(0, 10);
  const daysUntil = (key) => Math.round((ms(key) - ms(today())) / 86400000);
  const keyOf = (stamp) => {
    if (!stamp) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(stamp)) return stamp;
    if (!keys.has(stamp)) {
      const t = Date.parse(stamp);
      keys.set(stamp, t ? SC().easternDateKey(t) : '');
    }
    return keys.get(stamp);
  };
  function mondayOf(key) {
    const dow = new Date(ms(key)).getUTCDay();          // 0 Sun .. 6 Sat
    return addDays(key, -((dow + 6) % 7));
  }
  const thisMonday = () => mondayOf(today());

  // ── what a card is ────────────────────────────────────────
  const stage = (c) => P().stageForCase(c);
  const isOpen = (c) => !!c && c.state !== 'Lost' && !c.closedAt && !c.pendingClose;
  const FRONT = { uncovered: 1, interested: 1, 'pres-sched': 1, 'pres-ran': 1 };
  const isFront = (c) => !!FRONT[stage(c)];
  const LETTER = { 'gather-docs': 1, 'engagement-letter': 1 };

  /* Pipeline dollars start at Interested. Identified is something WE see;
     until the client wants to talk about it, it is not business. */
  const countsMoney = (c) => stage(c) !== 'uncovered';

  // Not placed under the new stages yet. Only the front of the board needs
  // a person's answer; anything already past Application is where it is.
  const needsSort = (c) => isOpen(c) && !c.sortedAt
    && (isFront(c) || (!!LETTER[stage(c)] && !c.submittedAt));

  const starred = (c) => isOpen(c) && c.starWeek === thisMonday();
  const hitList = () => SD().cases().filter(starred);

  // ── the household ─────────────────────────────────────────
  /* Two lookups, built once per paint: who a contact is, and which cards
     belong to one family. Every card asks about its family, so without
     them a board of 400 would read the whole book 400 times over. They
     last for one paint only, and not even that long if a card changes. */
  let snap = null;
  function book() {
    const v = SD().version();
    if (!snap || snap.v !== v) {
      if (!snap) setTimeout(() => { snap = null; }, 0);
      snap = { v: v, people: null, families: null };
    }
    return snap;
  }
  function person(id) {
    const b = book();
    if (!b.people) b.people = new Map(H()._cache.contacts.map(p => [p.id, p]));
    return b.people.get(id) || null;
  }
  function householdIdOf(c) {
    if (c.householdId) return c.householdId;
    const p = c.contactId && H().isStarted() ? person(c.contactId) : null;
    return (p && p.householdId) || null;
  }
  const familyKey = (c) => {
    const h = householdIdOf(c);
    return h ? 'h:' + h : (c.contactId ? 'c:' + c.contactId : null);
  };
  function kin(key) {
    const b = book();
    if (!b.families) {
      const m = new Map();
      SD().cases().forEach(x => { const k = familyKey(x); if (k) { if (m.has(k)) m.get(k).push(x); else m.set(k, [x]); } });
      b.families = m;
    }
    return b.families.get(key) || [];
  }
  function family(c) {                                 // every other case, any state
    const k = familyKey(c);
    return k ? kin(k).filter(x => x.recordId !== c.recordId) : [];
  }
  const casesOf = (hhId) => hhId ? kin('h:' + hhId).slice() : [];

  /* A client is somebody we have been paid by, or somebody a person has
     marked as one. Past Client is neither. */
  function isClient(c) {
    const hhId = householdIdOf(c);
    const people = !H().isStarted() ? []
      : (hhId ? H().contactsFor(hhId) : [c.contactId && person(c.contactId)].filter(Boolean));
    if (people.some(p => p.contactType === 'Client')) return true;
    return !!c.closedAt || family(c).some(x => !!x.closedAt);
  }

  /* The lead holds its place until the Funding Meeting, not until the
     money: that meeting is where the next one gets opened. */
  const leadActive = (x) => !!x.lead && x.state !== 'Lost' && !x.fundingMeetingAt && stage(x) !== 'uncovered';
  const activeLead = (c) => family(c).find(leadActive) || null;

  // The lead died, they are not a client yet, and nobody has picked another.
  function leadLost(c) {
    if (!isOpen(c) || stage(c) !== 'uncovered' || needsSort(c)) return null;
    const fam = family(c);
    const dead = fam.filter(x => x.lead && x.state === 'Lost' && x.lostAt)
      .sort((a, b) => String(b.lostAt).localeCompare(String(a.lostAt)))[0];
    if (!dead || fam.some(leadActive) || isClient(c)) return null;
    if (c.teamDecidedAt && c.teamDecidedAt > dead.lostAt) return null;   // the team already settled this one
    const due = addDays(keyOf(dead.lostAt), LEAD_LOST_DAYS);
    return { lead: dead, due: due, left: daysUntil(due), over: today() > due };
  }

  // ── client reviews ────────────────────────────────────────
  const reviewTasks = (hhId) => (hhId && T() && T().isStarted())
    ? T()._cache.tasks.filter(t => t.workflowTemplate === REVIEW_TPL && t.householdId === hhId && t.status !== 'done') : [];
  function nextReview(hhId) {
    const t = reviewTasks(hhId).filter(x => x.workflowStepId === REVIEW_STEP && x.dueDate)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
    return t ? t.dueDate : null;
  }
  const waitingFor = (hhId) => casesOf(hhId).filter(c => isOpen(c) && stage(c) === 'uncovered');
  const reviewDate = (hhId, from) =>
    addDays(from || today(), waitingFor(hhId).length ? REVIEW_WAITING : REVIEW_QUIET);

  /* When an Identified card comes back up. Its own date while that is still
     ahead; otherwise the family's next review, so scheduling one review
     carries every card that was waiting for it. */
  function comesUp(c) {
    const own = c.reviewAt || null;
    if (own && own >= today()) return own;
    return nextReview(householdIdOf(c)) || own;
  }

  // ── the clock ─────────────────────────────────────────────
  const clockStart = (c) => {
    const k = keyOf(c.stageAt || c.submittedAt || c.createdAt) || RULES_START;
    return k < RULES_START ? RULES_START : k;
  };
  /* The day this card stopped waiting on something else in its family: the
     lead was lost, had its Funding Meeting, or was told no. Its own clock
     starts then. Without this, a card that waited two months behind a lead
     would be late the same minute the lead fell through. */
  function freedAt(c) {
    return family(c).reduce((best, x) =>
      [x.lostAt, x.fundingMeetingAt, x.saidNoAt, x.teamDecidedAt].reduce((b, s) => {
        const k = keyOf(s); return k > b ? k : b;
      }, best), '');
  }
  /* { kind, due, left, over, why }
       due   the date shown on the card
       over  past the date AND past any grace — this is what sends it to
             Team Review
     Null where a stage has no limit (everything after Application). */
  function limit(c) {
    if (!isOpen(c) || needsSort(c)) return null;
    const s = stage(c);
    const mk = (kind, due, grace, why) => ({ kind: kind, due: due, left: due ? daysUntil(due) : null,
      over: !!due && today() > addDays(due, grace || 0), why: why });

    if (s === 'uncovered') {
      const lead = activeLead(c);
      const due = comesUp(c);
      const lost = leadLost(c);
      if (lost) return { kind: 'leadlost', due: lost.due, left: lost.left, over: lost.over, lead: lost.lead,
        why: 'Their lead opportunity was lost and nobody picked the next one' };
      if (due) return mk('review', due, GRACE, 'Its review date passed and nothing was recorded');
      if (lead) return { kind: 'behind', due: null, left: null, over: false, lead: lead };
      return Object.assign(mk('nodate', addDays([clockStart(c), freedAt(c)].sort()[1], 14), 0, 'No review date was ever set'), { missing: true });
    }
    if (s === 'pres-sched') {
      if (c.meetingAt) return mk('meeting', c.meetingAt, GRACE, 'The meeting date passed and nobody recorded what happened');
      return Object.assign(mk('nomeeting', addDays(clockStart(c), 14), 0, 'It has no meeting date'), { missing: true });
    }
    if (!DAYS[s]) return null;
    const due = addDays(clockStart(c), DAYS[s]);
    if (c.extendedUntil && c.extendedUntil > due) {
      return mk('extended', c.extendedUntil, 0, 'The extension ran out and it is still waiting');
    }
    return mk(s, due, 0,
      s === 'interested' ? '14 days without a meeting booked'
        : s === 'pres-ran' ? '30 days without an answer'
          : '14 days and the documents are still missing');
  }

  // ── Team Review ───────────────────────────────────────────
  // Why this card is in front of the team, in words, or null.
  function teamReason(c) {
    if (!isOpen(c)) return null;
    if (c.teamReviewAt) return c.teamReviewWhy || 'Sent to the team';
    if (needsSort(c)) return null;
    const l = limit(c);
    return l && l.over ? l.why : null;
  }
  const teamReview = () => SD().cases().filter(c => !!teamReason(c));
  const toSort = () => SD().cases().filter(needsSort);

  // ── the next step: a real task, never a second to-do list ─
  /* One pass over the open tasks, handed to every card in a paint. Asking
     per card would walk the whole task list once per opportunity. */
  function stepIndex(skipKind) {
    const out = {};
    if (!T() || !T().isStarted()) return out;
    const held = (RWG.wf && RWG.wf.blockedIds) ? RWG.wf.blockedIds() : {};
    T().open().forEach(t => {
      if (t.relatedType !== 'case' || !t.relatedId || held[t.id]) return;
      if (skipKind && t.kind === skipKind) return;
      const cur = out[t.relatedId];
      if (!cur || String(t.dueDate || '9999') < String(cur.dueDate || '9999')) out[t.relatedId] = t;
    });
    return out;
  }
  const nextStep = (c, idx) => (idx || stepIndex())[c.recordId] || null;
  // Required from Interested until the application is moving on its own.
  const wantsStep = (c) => isOpen(c) && !needsSort(c) && stage(c) !== 'uncovered'
    && (isFront(c) || !!DAYS[stage(c)]);

  // ── what usually comes next ───────────────────────────────
  const INS = { wl: 1, term: 1, di: 1, ltc: 1 };
  const NEXT = {
    investments: {
      funding: [{ product: 'wl', why: 'Whole life, through the Modified Distribution Strategy' }],
      review:  [{ product: 'ltc' }, { product: 'di' }, { product: 'plan' }]
    },
    planning: {
      funding: [{ product: 'wl', why: 'If the plan shows a protection gap first' },
                { product: 'inv', why: 'If the plan shows money to manage first' }],
      review:  [{ product: 'ltc' }, { product: 'di' }]
    },
    insurance: {
      funding: [{ product: 'inv', why: 'Bank cash or outside investments we can take over' }],
      review:  [{ product: 'ltc' }, { product: 'plan' }]
    }
  };
  const FAMILY_OF = (p) => INS[p] ? (p === 'term' ? 'wl' : p) : (p === 'annuity' ? 'inv' : p);
  // Never suggests what the family already has on the board or on the books.
  function suggest(c, when) {
    const set = NEXT[c.product === 'plan' ? 'planning' : (INS[c.product] ? 'insurance' : 'investments')];
    const have = {}; have[FAMILY_OF(c.product)] = 1;
    family(c).forEach(x => { if (x.state !== 'Lost') have[FAMILY_OF(x.product)] = 1; });
    return (set[when] || []).filter(s => !have[FAMILY_OF(s.product)]);
  }

  /* The Funding Meeting belongs to business that is landing or has landed
     under the new rules. The years before are finished; asking for a
     meeting on each of them would be noise. */
  const FUNDING_AT = { funding: 1, 'deliver-plan': 1 };
  function wantsFunding(c) {
    if (!c || c.state === 'Lost' || c.fundingMeetingAt) return false;
    if (c.closedAt) return keyOf(c.closedAt) >= RULES_START;
    return !!c.pendingClose || !!FUNDING_AT[stage(c)];
  }

  return {
    RULES_START, WAITING, ALONGSIDE, GRACE, REVIEW_TPL, REVIEW_STEP,
    waitingLabel, today, addDays, daysUntil, keyOf, mondayOf, thisMonday,
    stage, isOpen, isFront, countsMoney, needsSort, starred, hitList,
    householdIdOf, family, casesOf, isClient, activeLead, leadActive, leadLost,
    reviewTasks, nextReview, waitingFor, reviewDate, comesUp,
    limit, teamReason, teamReview, toSort,
    stepIndex, nextStep, wantsStep, suggest, wantsFunding
  };
})();
